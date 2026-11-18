import { SceneViewport } from "@sketch/viewport";
import { useMemo, useState } from "react";
import {
  createExperimentScene,
  experimentDefaults,
  perspectiveDepth,
  type ExperimentValues,
} from "./blender-experiment-scene";
import { experiments } from "./i18n/blender-experiments-zh-CN";
import type { LessonId } from "./i18n/blender-zh-CN";

type Attempt = {
  values: ExperimentValues;
  prediction: number | null;
  checked: boolean;
  reference: boolean;
};

const initialAttempt: Attempt = {
  values: experimentDefaults,
  prediction: null,
  checked: false,
  reference: false,
};

export function BlenderExperiment({ lesson }: { lesson: LessonId }) {
  const experiment = experiments[lesson];
  const [attempts, setAttempts] = useState<Partial<Record<LessonId, Attempt>>>({});
  const attempt = attempts[lesson] ?? initialAttempt;
  const values = attempt.reference ? experimentDefaults : attempt.values;
  const scene = useMemo(() => createExperimentScene(lesson, values), [lesson, values]);
  const canCheck =
    !attempt.reference && attempt.prediction !== null && experiment.ready(attempt.values);
  const ratio = (values.distance + perspectiveDepth) / (values.distance - perspectiveDepth);

  function update(patch: Partial<Attempt>) {
    setAttempts((current) => ({
      ...current,
      [lesson]: { ...(current[lesson] ?? initialAttempt), ...patch },
    }));
  }

  return (
    <div className="blender-lab">
      <div className="blender-lab-view">
        <div className="blender-image-head">
          <strong>网页 3D 实验</strong>
          <span>{attempt.reference ? "初始画面" : "实验画面"}</span>
        </div>
        <div className="blender-lab-canvas" role="img" aria-label={experiment.sceneLabel}>
          <SceneViewport scene={scene} interactiveCamera={false} />
        </div>
        <div className="blender-lab-caption">
          <p>
            {experiment.sceneLabel}
            {lesson === "perspective" &&
              `。近物约为远物的 ${ratio.toFixed(2)} 倍（按物体中心深度估算）。`}
          </p>
          <div role="group" aria-label="画面对照">
            <button
              type="button"
              aria-pressed={attempt.reference}
              onClick={() => update({ reference: true })}
            >
              初始画面
            </button>
            <button
              type="button"
              aria-pressed={!attempt.reference}
              onClick={() => update({ reference: false })}
            >
              实验画面
            </button>
          </div>
        </div>
      </div>
      <div className="blender-lab-actions">
        <fieldset>
          <legend>1. 先预测</legend>
          <p>{experiment.question}</p>
          {experiment.choices.map((choice, index) => (
            <label className="blender-lab-choice" key={choice}>
              <input
                type="radio"
                name="prediction"
                checked={attempt.prediction === index}
                onChange={() => update({ prediction: index, checked: false })}
              />
              {choice}
            </label>
          ))}
        </fieldset>
        <fieldset disabled={attempt.reference}>
          <legend>2. 动手试验</legend>
          <p>{experiment.direction}</p>
          {experiment.controls.map((control) => {
            const id = `experiment-${control.key}`;
            const value = values[control.key];
            const display = `${value.toFixed(control.precision ?? 0)}${control.unit}`;
            return (
              <div className="blender-lab-slider" key={control.key}>
                <label htmlFor={id}>{control.label}</label>
                <output htmlFor={id}>{display}</output>
                <input
                  id={id}
                  type="range"
                  min={control.min}
                  max={control.max}
                  step={control.step}
                  value={value}
                  aria-valuetext={display}
                  onChange={(event) =>
                    update({
                      values: {
                        ...attempt.values,
                        [control.key]: event.currentTarget.valueAsNumber,
                      },
                      checked: false,
                    })
                  }
                />
              </div>
            );
          })}
        </fieldset>
        <div className="blender-lab-verify">
          <h3>3. 验证结果</h3>
          <div className="blender-lab-buttons">
            <button
              type="button"
              className="accent"
              disabled={!canCheck}
              onClick={() => update({ checked: true })}
            >
              验证我的预测
            </button>
            <button type="button" onClick={() => update(initialAttempt)}>
              复位
            </button>
          </div>
          <div role="status" className="blender-lab-feedback">
            {attempt.checked && (
              <p>
                <strong>
                  {attempt.prediction === experiment.correct
                    ? "预测与实验一致。"
                    : "再仔细比较初始画面与实验画面。"}
                </strong>{" "}
                {experiment.explanation}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
