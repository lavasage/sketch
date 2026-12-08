import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyPatch, checkAdjust, checkSetup, quantity, resolveLevel, scoreLevel } from "./score.mjs";
import { fromEulerDeg } from "./score-placement.mjs";

const added = (role, primitive, location, dimensions, rotationDeg = [0, 0, 0]) => ({
  name: role,
  role,
  primitive,
  location,
  dimensions,
  rotationDeg,
});
const camera = {
  location: [0, -8, 2],
  rotationQuaternion: fromEulerDeg([90, 0, 0]),
  scale: [1, 1, 1],
};
const objects = [
  added("cube", "cube", [0, 0, 2], [2, 2, 2]),
  added("sphere", "uv_sphere", [0, -2, 2], [2, 2, 2]),
  added("cylinder", "cylinder", [0, 0, 4], [1, 1, 2]),
];
const scene = { objects: {} };
const snapshot = () => ({
  objects: { "camera-main": structuredClone(camera) },
  cameras: { "camera-main": { lens: 35, sensorWidth: 36, aspect: 1 } },
  added: structuredClone(objects),
});
const read = (name, term, current = snapshot()) =>
  quantity(name, term, { snapshot: current, scene });
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);

test("frame.overlap 检查全部遮挡与分开", () => {
  const term = { of: ["sphere", "cube"] };
  near(read("frame.overlap", term), 1);
  const current = snapshot();
  current.added[1].dimensions = [1, 1, 1];
  current.added[1].location[0] = 1.8;
  near(read("frame.overlap", term, current), 0);
  current.added[1].location[0] = 4;
  assert.ok(Number.isNaN(read("frame.overlap", term, current)));
  assert.ok(Number.isNaN(read("frame.overlap", { of: ["cube", "sphere"] })));
});

test("depth.order 按相机深度检查近、远", () => {
  assert.equal(read("depth.order", { of: ["sphere", "cube"] }), 1);
  assert.equal(read("depth.order", { of: ["cube", "sphere"] }), 0);
});

test("view.faceAngle 区分正对和转过 45°", () => {
  const term = { object: "cube" };
  near(read("view.faceAngle", term), 0);
  const current = snapshot();
  current.added[0].rotationDeg[2] = 45;
  near(read("view.faceAngle", term, current), 45);
});

test("camera.pitch 量出水平和俯拍 30°", () => {
  near(read("camera.pitch", {}), 0);
  const current = snapshot();
  current.objects["camera-main"].rotationQuaternion = fromEulerDeg([60, 0, 0]);
  near(read("camera.pitch", {}, current), 30);
});

test("pair.contact 量出上下两面接实和悬空", () => {
  const term = { of: ["cylinder", "cube"] };
  near(read("pair.contact", term), 0);
  const current = snapshot();
  current.added[2].location[2] += 0.2;
  near(read("pair.contact", term, current), 0.2);
});

test("pair.axisAligned 量出两形体的中心轴偏移", () => {
  const term = { of: ["cylinder", "cube"] };
  near(read("pair.axisAligned", term), 0);
  const current = snapshot();
  current.added[2].location[0] += 0.2;
  near(read("pair.axisAligned", term, current), 0.2);
});

test("object.proportion 用应用缩放后的局部轴尺寸", () => {
  near(read("object.proportion", { object: "cylinder" }), 2);
  near(read("object.proportion", { object: "cylinder", axes: ["x", "z"] }), 0.5);
});

test("摆放逐轴检查容差和缺少对象，角度跨 360° 不误报", () => {
  const setup = { objects, camera: { lens: 35 } };
  const current = snapshot();
  current.added[0].rotationDeg[2] = 359;
  current.added[1].location[0] = 0.05;
  assert.equal(checkSetup(setup, current).passed, true);
  current.added[1].dimensions[0] += 0.4;
  current.added.pop();
  const result = checkSetup(setup, current);
  assert.equal(result.passed, false);
  const wrongSize = result.items.find((item) => item.role === "sphere" && !item.ok);
  assert.equal(wrongSize.axis, "x");
  near(wrongSize.delta, 0.4);
  assert.ok(result.items.some((item) => item.role === "cylinder" && item.value === null));
});

test("越界只给相关分项零分，范围内保留偏小、偏大建议", () => {
  const current = snapshot();
  const advice = { low: "目标太小", high: "目标太大" };
  const level = {
    id: "sample",
    scene,
    setup: { objects },
    adjust: {
      limits: { sphere: { maxOffset: 0.5 }, "camera-main": { rotateDeg: 20, lens: [18, 120] } },
    },
    scoring: {
      passScore: 0.8,
      stars: [],
      terms: [
        {
          id: "overlap",
          kind: "band",
          quantity: "frame.overlap",
          of: ["sphere", "cube"],
          target: 0.5,
          weight: 1,
          advice,
        },
        {
          id: "contact",
          kind: "band",
          quantity: "pair.contact",
          of: ["cylinder", "cube"],
          target: 0.1,
          weight: 1,
          advice,
        },
      ],
    },
  };
  const initialSnapshot = snapshot();
  assert.equal(scoreLevel(level, current, { initialSnapshot }).terms[0].advice, advice.high);
  assert.equal(scoreLevel(level, current, { initialSnapshot }).terms[1].advice, advice.low);
  current.added[1].location[0] = 0.75;
  const result = scoreLevel(level, current, { initialSnapshot });
  assert.equal(result.terms[0].hit, 0);
  assert.deepEqual(
    result.terms[0].reasons.map(({ role, code }) => [role, code]),
    [["sphere", "out_of_range"]],
  );
  assert.ok(result.terms[1].hit > 0);
});

test("检测相机焦距、姿态和物体尺寸越界，给出各自原因", () => {
  const current = snapshot();
  current.objects["camera-main"].rotationQuaternion = fromEulerDeg([60, 0, 0]);
  current.cameras["camera-main"].lens = 15;
  current.added[0].location[0] = 0.2;
  current.added[2].dimensions[2] += 0.3;
  const level = {
    setup: { objects },
    adjust: {
      operable: ["cylinder", "camera-main"],
      limits: {
        cylinder: { maxDimensionDelta: 0.2 },
        "camera-main": { rotateDeg: 20, lens: [18, 120] },
      },
    },
  };
  assert.deepEqual(
    checkAdjust(level, current, snapshot()).issues.map(({ role, field, code, direction }) => [
      role,
      field,
      code,
      direction,
    ]),
    [
      ["cube", "location", "not_operable", undefined],
      ["cylinder", "maxDimensionDelta", "out_of_range", "high"],
      ["camera-main", "rotateDeg", "out_of_range", "high"],
      ["camera-main", "lens", "out_of_range", "low"],
    ],
  );
});

test("摆放步骤只检查指定物体与字段", () => {
  const current = snapshot();
  current.added[0].dimensions = [1, 1, 1];
  const setup = { objects };
  assert.equal(checkSetup(setup, current, { roles: ["cube"], fields: ["location"] }).passed, true);
  assert.equal(
    checkSetup(setup, current, { roles: ["cube"], fields: ["dimensions"] }).passed,
    false,
  );
});

test("多组意图分别应用数值覆盖，上限替代原有下限", () => {
  const current = snapshot();
  const level = {
    id: "intent-sample",
    scene,
    intents: [
      { options: [{ id: "horizontal", overrides: { pitch: { max: 5 } } }] },
      { options: [{ id: "thin", overrides: { ratio: { target: 2 } } }] },
    ],
    scoring: {
      passScore: 1,
      stars: [],
      terms: [
        { id: "pitch", kind: "atLeast", quantity: "camera.pitch", min: 15, zero: 15, weight: 1 },
        {
          id: "ratio",
          kind: "band",
          quantity: "object.proportion",
          object: "cylinder",
          target: 1,
          zero: 1,
          weight: 1,
        },
      ],
    },
  };
  assert.equal(scoreLevel(level, current).passed, false);
  const intentId = ["horizontal", "thin"];
  const result = scoreLevel(level, current, { intentId });
  assert.equal(result.passed, true);
  assert.deepEqual(result.intentId, intentId);
  assert.throws(() => scoreLevel(level, current, { intentId: ["horizontal", "unknown"] }));
});

test("网格判分保留陶罐差异位置，尺寸、顶点数和倒角各自计量", () => {
  const current = snapshot();
  const mesh = current.added[2];
  mesh.mesh = { vertexCount: 96, faceCount: 66, bevelled: true, profile: Array(17).fill(0.1) };
  mesh.mesh.profile[8] = 0.13;
  const profile = Array(17).fill(0.1);
  near(read("mesh.profile", { object: "cylinder", profile }, current), 0.03);
  assert.equal(read("mesh.vertexCount", { object: "cylinder" }, current), 96);
  assert.equal(read("mesh.dimensions", { object: "cylinder", axis: "z" }, current), 2);
  near(read("mesh.dimensions", { object: "cylinder", dimensions: [1, 0.95, 2] }, current), 0.05);
  assert.equal(read("mesh.bevelled", { object: "cylinder" }, current), 1);
  const level = {
    id: "pot",
    scene,
    scoring: {
      passScore: 1,
      stars: [],
      terms: [
        {
          id: "silhouette",
          kind: "band",
          quantity: "mesh.profile",
          object: "cylinder",
          profile,
          target: 0,
          tol: 0.01,
          zero: 0.04,
          weight: 1,
        },
      ],
    },
  };
  const evidence = scoreLevel(level, current);
  const worst = evidence.terms[0].profile;
  assert.equal(worst.heightFraction, 0.5);
  near(worst.delta, 0.03);
  assert.equal(evidence.passed, false);
  mesh.mesh.profile[8] = 0.07;
  const inset = scoreLevel(level, current);
  near(inset.terms[0].profile.delta, -0.03);
  assert.equal(inset.passed, false);
  mesh.mesh.profile[8] = 0.1;
  assert.equal(scoreLevel(level, current).passed, true);
  mesh.mesh.profile.pop();
  assert.equal(scoreLevel(level, current).passed, false);
});

test("灯杆必须是底座的子级，合并不算通过", () => {
  const current = snapshot();
  current.added[0].role = "lamp-base";
  current.added[2].role = "lamp-rod";
  current.added[2].parent = "lamp-base";
  assert.equal(read("object.parent", { object: "lamp-rod", parent: "lamp-base" }, current), 1);
  current.added[2].parent = null;
  assert.equal(read("object.parent", { object: "lamp-rod", parent: "lamp-base" }, current), 0);
});

test("公牛图只数没有角色的基本体，外框贴着素材", () => {
  const current = snapshot();
  current.added.push({
    name: "花瓶",
    role: null,
    primitive: "asset-vase",
    location: [0, 0, 0.1],
    dimensions: [0.12, 0.12, 0.2],
    rotationDeg: [0, 0, 0],
  });
  const block = current.added[0];
  block.role = null;
  block.location = [0, 0, 0.1];
  block.dimensions = [0.12, 0.12, 0.2];
  assert.equal(read("group.count", { primitives: ["cube", "uv_sphere", "cylinder", "cone"] }, current), 1);
  near(read("group.fit", { object: "asset-vase" }, current), 0);
});

test("04-4 按坐标并排的球腹与柱颈满分，重叠、空台和过大体块不通过", () => {
  const { levels } = JSON.parse(readFileSync(new URL("../modeling.levels.json", import.meta.url), "utf8"));
  const level = levels.find(({ id }) => id === "structure-04-bull");
  const vase = added("asset-vase", "asset-vase", [0.68, 0.14, 0.10], [0.14, 0.14, 0.20]);
  const belly = added(null, "uv_sphere", [0.44, 0.14, 0.075], [0.14, 0.14, 0.15]);
  const neck = added(null, "cylinder", [0.44, 0.14, 0.17], [0.062, 0.062, 0.06]);
  const grade = (...parts) => scoreLevel(level, { ...snapshot(), added: [vase, ...parts] });
  const sideBySide = grade(belly, neck);
  assert.equal(sideBySide.score, 1);
  assert.equal(sideBySide.passed, true);
  const overlapping = [belly, neck].map((part) => ({
    ...part,
    location: [vase.location[0], ...part.location.slice(1)],
  }));
  assert.equal(grade(...overlapping).passed, false);
  assert.equal(grade().score, 0);
  assert.equal(grade(added(null, "cube", [0.44, 0.14, 0.10], [0.14, 0.14, 0.20])).passed, false);
  assert.equal(grade(belly, { ...neck, primitive: "cube" }).passed, false);
  assert.equal(grade(belly, { ...neck, location: [0.50, 0.14, 0.17] }).passed, false);
  assert.equal(grade(added(null, "cube", [0.44, 0.14, 0.2], [0.48, 0.48, 0.4])).passed, false);
  assert.equal(grade(belly, neck, belly, neck).passed, false);
});

test("灯光种类、正交和材质旋钮按快照读数", () => {
  const current = snapshot();
  current.lights = { "key-light": { type: "SPOT", energy: 40, color: [1, 0.8, 0.4], size: 0.5 } };
  current.viewport = "ORTHO";
  current.added[2].role = "jar";
  current.added[2].material = { value: 0.2, roughness: 0.8, metallic: 0, transmission: 0 };
  current.added[2].mesh = {
    vertexCount: 1,
    faceCount: 1,
    bevelled: false,
    smooth: true,
    profile: Array(17).fill(0.1),
  };
  assert.equal(read("light.type", { light: "key-light" }, current), 2);
  assert.equal(read("light.energy", { light: "key-light" }, current), 40);
  near(read("light.warmth", { light: "key-light" }, current), 0.6);
  assert.equal(read("view.orthographic", {}, current), 1);
  assert.equal(read("material.value", { object: "jar" }, current), 0.2);
  assert.equal(read("mesh.smooth", { object: "jar" }, current), 1);
  assert.equal(read("material.assigned", {}, current), 1);
  current.lights["辅光"] = { type: "AREA", energy: 20, color: [1, 1, 1], size: 1 };
  current.lights["fill-light"] = current.lights["辅光"];
  assert.equal(read("keyFillRatio", { key: "key-light", fill: "fill-light" }, current), 2);
  current.viewportCardinal = "top";
  assert.equal(read("view.cardinal", { cardinal: "top" }, current), 1);
  current.cameras["camera-main"].dof = { enabled: true, focus: "middle", aperture: 2.8 };
  current.cameraAlignDeg = 3;
  assert.equal(read("camera.focus", { focus: "middle" }, current), 1);
  assert.equal(read("camera.dofEnabled", {}, current), 1);
  assert.equal(read("camera.aperture", {}, current), 2.8);
  assert.equal(read("camera.align", {}, current), 3);
  assert.equal(read("camera.aspect", {}, current), 1);
});

test("真实光源有新灯时读新灯，没有新灯时读主光", () => {
  const current = snapshot();
  current.added[0].role = "subject-cube";
  current.added[0].location = [0, 0, 0.1];
  current.lights = {
    "key-light": {
      type: "POINT",
      energy: 10,
      color: [1, 1, 1],
      size: 0.1,
      location: [0, -1, 0.5],
    },
  };
  const term = { light: "student-or-key" };
  assert.equal(read("light.type", term, current), 0);
  assert.equal(read("light.energy", term, current), 10);
  current.lights["点光.001"] = {
    type: "AREA",
    energy: 40,
    color: [0.7, 0.75, 0.9],
    size: 0.8,
    location: [0, -0.4, 1.2],
  };
  assert.equal(read("light.type", term, current), 3);
  assert.equal(read("light.energy", term, current), 40);
  near(read("light.warmth", term, current), -0.2);
  const elevation = read(
    "key.elevation",
    { light: "student-or-key", subject: "subject-cube", camera: "camera-main" },
    current,
  );
  assert.ok(elevation > 45, `仰角 ${elevation} 应来自学生新灯`);
});

test("无 scene 配置的第三批关卡判分不抛 groundPlaneZ，公牛图优先使用真实 bounds", () => {
  const current = snapshot();
  current.added.push({
    name: "花瓶",
    role: null,
    primitive: "asset-vase",
    location: [0, 0, 0],
    dimensions: [0.12, 0.12, 0.25],
    bounds: { min: [-0.06, -0.06, 0], max: [0.06, 0.06, 0.25] },
    rotationDeg: [0, 0, 0],
  });
  const block = current.added[0];
  block.role = null;
  block.location = [0, 0, 0.125];
  block.dimensions = [0.12, 0.12, 0.25];
  block.bounds = { min: [-0.06, -0.06, 0], max: [0.06, 0.06, 0.25] };
  near(read("group.fit", { object: "asset-vase" }, current), 0);

  current.added[2].role = "jar";
  current.added[2].material = { value: 0.2, roughness: 0.8, metallic: 0, transmission: 0 };
  const levelWithoutScene = {
    id: "material-01-value",
    scoring: {
      passScore: 1,
      hardFloor: 1,
      stars: [{ stars: 1, minScore: 1, title: "调深了" }],
      terms: [
        {
          id: "value",
          kind: "atLeast",
          quantity: "material.value",
          object: "jar",
          max: 0.35,
          zero: 0.8,
          weight: 1,
        },
      ],
    },
  };
  const result = scoreLevel(levelWithoutScene, current);
  assert.equal(result.passed, true);
  assert.equal(result.score, 1);
});

test("尺寸已接近目标但 Z 穿出台面时，仍然报出位置偏差", () => {
  const setup = {
    objects: [
      {
        role: "subject-cube",
        primitive: "cube",
        location: [-0.1625, 0, 0.125],
        dimensions: [0.25, 0.25, 0.25],
      },
    ],
  };
  const clipped = checkSetup(
    setup,
    {
      added: [],
      outside: [
        {
          name: "立方体",
          primitive: "cube",
          role: null,
          location: [-0.1625, 0, 0.0125],
          tableLocation: [-0.1625, 0, 0.0125],
          dimensions: [0.25, 0.25, 0.25],
        },
      ],
    },
    { roles: ["subject-cube"], fields: ["location"] },
  );
  const height = clipped.items.find((item) => item.field === "location" && item.axis === "z");
  assert.equal(height.value, 0.0125);
  assert.equal(height.target, 0.125);
  assert.ok(Math.abs(height.delta + 0.1125) < 1e-9);
  assert.equal(
    clipped.items.find((item) => item.field === "primitive")?.outOfBounds,
    undefined,
  );

  const oversized = checkSetup(
    setup,
    {
      added: [],
      outside: [
        {
          name: "立方体",
          primitive: "cube",
          role: null,
          location: [0, 0, 1],
          dimensions: [2, 2, 2],
        },
      ],
    },
    { roles: ["subject-cube"], fields: ["location"] },
  );
  assert.equal(oversized.items.find((item) => item.field === "primitive")?.outOfBounds, true);
});

test("第 1 步已绑定的方体穿到 Z=0.0125 时，报位置差而不是没有立方体", () => {
  const setup = {
    objects: [
      {
        role: "subject-cube",
        primitive: "cube",
        location: [-0.1625, 0, 0.125],
        dimensions: [0.25, 0.25, 0.25],
      },
    ],
  };
  const report = checkSetup(setup, {
    added: [],
    outside: [
      {
        name: "立方体",
        primitive: "cube",
        role: "subject-cube",
        location: [-0.1625, 0, 0.0125],
        tableLocation: [-0.1625, 0, 0.0125],
        dimensions: [0.25, 0.25, 0.25],
      },
    ],
  });
  assert.equal(report.items.some((item) => item.field === "primitive"), false);
  const height = report.items.find((item) => item.field === "location" && item.axis === "z");
  assert.equal(height.value, 0.0125);
  assert.equal(height.target, 0.125);
  assert.equal(height.ok, false);
  assert.equal(report.items.find((item) => item.field === "location" && item.axis === "x").ok, true);
  assert.equal(report.items.find((item) => item.field === "dimensions" && item.axis === "x").ok, true);
});

const batch3Levels = JSON.parse(
  readFileSync(new URL("../batch3.levels.json", import.meta.url), "utf8"),
).levels;
const modelingLevels = JSON.parse(
  readFileSync(new URL("../modeling.levels.json", import.meta.url), "utf8"),
).levels;
const batch3 = JSON.parse(readFileSync(new URL("../batch3.levels.json", import.meta.url), "utf8")).levels;
const batch4 = JSON.parse(readFileSync(new URL("../batch4.levels.json", import.meta.url), "utf8")).levels;

test("03 正对的建筑方盒得满分，普通方体不能替代建筑方盒", () => {
  const level = batch3Levels.find((item) => item.id === "perspective-01-face");
  const current = snapshot();
  const location = [0, 0, 0.07];
  current.added = [{
    name: "建筑方盒", role: "perspective-box", primitive: "cube",
    location, dimensions: [0.24, 0.16, 0.14], rotationDeg: [0, 0, 0],
  }];
  const correct = scoreLevel(level, current);
  assert.equal(correct.score, 1);
  assert.equal(correct.passed, true);
  current.added[0].rotationDeg[2] = 18;
  assert.equal(scoreLevel(level, current).passed, false);

  current.added[0].role = "subject-cube";
  const missing = scoreLevel(level, current);
  assert.equal(missing.score, 0);
  assert.equal(missing.passed, false);
  const term = missing.terms[0];
  assert.equal(term.reasons[0].code, "object_missing");
  assert.match(term.advice, /找不到建筑方盒/);
  assert.match(term.advice, /Ctrl\+Z.*重新开始/);
});

test("03 模型被删除后，俯拍和用户正交均不能给空台得分", () => {
  const current = snapshot();
  current.objects["camera-main"].rotationQuaternion = fromEulerDeg([65, 0, 0]);
  current.viewport = "ORTHO";
  current.added = [];
  for (const id of ["perspective-03-pitch", "perspective-04-ortho"]) {
    const result = scoreLevel(batch3Levels.find((level) => level.id === id), current);
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
    assert.equal(result.terms[0].reasons[0].code, "object_missing");
  }
});

test("03-4 正交观察需要看到建筑，视口空白或缺少可见证据都拒绝", () => {
  const level = batch3.find((item) => item.id === "perspective-04-ortho");
  const current = snapshot();
  current.added = [added("perspective-box", "cube", [0, 0, 0.07], [0.24, 0.16, 0.14])];
  current.viewport = "ORTHO";
  assert.equal(scoreLevel(level, current).passed, false);
  current.orthographicSubjectVisible = false;
  assert.equal(scoreLevel(level, current).passed, false);
  assert.match(scoreLevel(level, current).terms[1].advice, /移回画面/);
  current.orthographicSubjectVisible = true;
  assert.equal(scoreLevel(level, current).passed, true);
  current.viewport = "PERSP";
  assert.equal(scoreLevel(level, current).passed, false);
});

test("04-2 平滑直圆柱被拒，收口或真实内压口沿可以通过", () => {
  const level = modelingLevels.find((item) => item.id === "structure-02-jar");
  const profile = level.scoring.terms.find((item) => item.id === "profile").profile;
  const jar = added("jar", "cylinder", [0.24, -0.04, 0.10], [0.16, 0.16, 0.20]);
  jar.mesh = { smooth: true, profile: profile.slice() };
  const current = { ...snapshot(), added: [jar] };
  assert.equal(scoreLevel(level, current).passed, true);
  jar.mesh.profile.fill(0.075);
  const cylinder = scoreLevel(level, current);
  assert.equal(cylinder.passed, false);
  assert.match(cylinder.terms.find((item) => item.id === "jar-shape").advice, /中间一圈/);
  assert.equal(scoreLevel(level, current, { stepId: "smooth" }).passed, false);
  jar.mesh.recessedRim = true;
  assert.equal(scoreLevel(level, current).passed, true);
});

test("04-3 只收左区贴台且左侧长边确实倒角的书", () => {
  const level = modelingLevels.find((item) => item.id === "structure-03-book");
  const book = added("book", "cube", [-0.24, 0.04, 0.015], [0.16, 0.22, 0.03]);
  book.tableBounds = { min: [-0.32, -0.07, 0], max: [-0.16, 0.15, 0.03] };
  book.mesh = { bevelled: true, leftSpine: true };
  const grade = (change) => scoreLevel(level, { ...snapshot(), added: [{ ...book, ...change }] });
  assert.equal(grade({}).passed, true);
  assert.equal(grade({ location: [0.24, 0.04, 0.015] }).passed, false);
  assert.equal(grade({ tableBounds: { ...book.tableBounds, min: [-0.32, -0.07, 0.012] } }).passed, false);
  assert.equal(grade({ mesh: { bevelled: true, leftSpine: false } }).passed, false);
  assert.equal(grade({ rotationDeg: [0, 0, 180] }).passed, false);
});

test("05-1 正确影位也必须有主光，旧光影关同样拦灭灯", () => {
  const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const catalog = load("../light-unit.levels.json");
  const template = load("./fixtures/light-template.json");
  for (const level of catalog.levels.slice(0, 2)) {
    const resolved = resolveLevel(catalog, level);
    const solved = applyPatch(applyPatch(template, level.scene.overrides), level.solution);
    assert.equal(scoreLevel(resolved, solved).passed, true);
    const dark = applyPatch(solved, { "key-light": { light: { energy: 0 } } });
    const score = scoreLevel(resolved, dark);
    assert.equal(score.passed, false);
    assert.match(score.terms.find(({ id }) => id === "key-power").advice, /功率/);
  }
});

test("07-2 近切开场两种意图均拒，留缝与轻挡各有可通过动作及建议", () => {
  const level = batch4.find((item) => item.id === "space-02-overlap");
  const current = snapshot();
  current.cameras["camera-main"].projection = { type: "ORTHO", min: [-4, -4], max: [4, 4] };
  const book = added("front", "cube", [-1.48, -2, 1.65], [1, 1, 0.8]);
  current.added = [book, added("middle", "cylinder", [0, 0, 2], [2, 2, 2])];
  const check = (intentId) => scoreLevel(level, current, { intentId });
  assert.equal(check("apart").passed, false);
  assert.match(check("apart").terms[0].advice, /空隙/);
  assert.equal(check("overlap").passed, false);
  assert.match(check("overlap").terms[0].advice, /向右挪/);
  book.location[0] = -1.7;
  assert.equal(check("apart").passed, true);
  assert.equal(check("overlap").passed, false);
  book.location[0] = -0.8;
  assert.equal(check("overlap").passed, true);
  assert.equal(check("apart").passed, false);
});

test("REQ-010 PQA1: light-04-three-planes 主光停在初始位必判不通过，移到侧面 100% 通过", () => {
  const level = batch3Levels.find((item) => item.id === "light-04-three-planes");
  assert.ok(level);

  const makeLightSnap = (lightLocation) => ({
    objects: {
      "camera-main": structuredClone(camera),
      "key-light": {
        location: lightLocation,
        rotationQuaternion: [1, 0, 0, 0],
        scale: [1, 1, 1],
      },
    },
    lights: {
      "key-light": {
        type: "AREA",
        energy: 40,
        color: [1, 1, 1],
        size: 0.6,
        location: lightLocation,
      },
    },
    cameras: { "camera-main": { lens: 35, sensorWidth: 36, aspect: 1 } },
    added: [
      {
        name: "立方体",
        role: "subject-cube",
        primitive: "cube",
        location: [0, 0, 0.07],
        tableLocation: [0, 0, 0.07],
        dimensions: [0.24, 0.16, 0.14],
        rotationDeg: [0, 0, 0],
      },
    ],
  });

  const expectedAdvice = /X=0\.45、Y=-0\.45、Z=0\.55/;

  // 反例 1：主光停在模板默认初始位 (-0.45, -0.48, 0.735) -> 必判不通过并给出中文提示
  const untouched = scoreLevel(level, makeLightSnap([-0.45, -0.48, 0.735]));
  assert.equal(untouched.passed, false);
  assert.equal(untouched.hardOk, false);
  const movedTerm = untouched.terms.find((t) => t.id === "moved");
  assert.ok(movedTerm);
  assert.equal(movedTerm.hit, 0);
  assert.match(movedTerm.advice, expectedAdvice);

  // 反例 2：主光只微动 0.10m (< 0.25m) -> 仍判不通过并提示移到侧面
  const barelyMoved = scoreLevel(level, makeLightSnap([-0.55, -0.48, 0.735]));
  assert.equal(barelyMoved.passed, false);
  assert.match(barelyMoved.terms.find((t) => t.id === "moved").advice, expectedAdvice);

  // 正例：主光移到侧面 (-1.20, -0.545, 0.80) -> 100% 通过
  const movedToSide = scoreLevel(level, makeLightSnap([-1.2, -0.545, 0.8]));
  assert.equal(movedToSide.passed, true);
  assert.equal(movedToSide.score, 1);
  assert.equal(movedToSide.stars, 1);
  const working = makeLightSnap([0.45, -0.45, 0.55]);
  const check = (stepId) => scoreLevel(level, working, { stepId });
  assert.equal(check("move-light").passed, true);
  assert.equal(check("mark-planes").passed, false);
  working.viewport = "CAMERA";
  assert.equal(check("mark-planes").passed, true);
  working.lights["key-light"].energy = 0;
  assert.equal(check("move-light").passed, false);
  assert.equal(check("mark-planes").passed, false);
});

test("P4: structure-01-lamp-frame 底座只改尺寸但 Z=0.4 悬空必判不通过并报位置偏差", () => {
  const level = modelingLevels.find((item) => item.id === "structure-01-lamp-frame");
  assert.ok(level);

  const floatingSnap = {
    objects: { "camera-main": structuredClone(camera) },
    cameras: { "camera-main": { lens: 35, sensorWidth: 36, aspect: 1 } },
    added: [
      {
        name: "立方体",
        role: "lamp-base",
        primitive: "cube",
        location: [0, 0, 0.4],
        tableLocation: [0, 0, 0.4],
        dimensions: [0.14, 0.14, 0.03],
        rotationDeg: [0, 0, 0],
      },
      {
        name: "圆柱",
        role: "lamp-rod",
        primitive: "cylinder",
        parent: "lamp-base",
        location: [0, 0, 0.515],
        tableLocation: [0, 0, 0.515],
        dimensions: [0.03, 0.03, 0.2],
        rotationDeg: [0, 0, 0],
      },
    ],
  };
  const floating = scoreLevel(level, floatingSnap);
  assert.equal(floating.passed, false);
  assert.equal(floating.hardOk, false);
  const locTerm = floating.terms.find((t) => t.id === "base-location");
  assert.ok(locTerm);
  assert.equal(locTerm.hit, 0);
  assert.ok(locTerm.deltaCm >= 35, `应报出明显位置偏差，实际 ${locTerm.deltaCm}cm`);

  const groundedSnap = {
    objects: { "camera-main": structuredClone(camera) },
    cameras: { "camera-main": { lens: 35, sensorWidth: 36, aspect: 1 } },
    added: [
      {
        name: "立方体",
        role: "lamp-base",
        primitive: "cube",
        location: [0, -0.12, 0.015],
        tableLocation: [0, -0.12, 0.015],
        dimensions: [0.14, 0.14, 0.03],
        rotationDeg: [0, 0, 0],
      },
      {
        name: "圆柱",
        role: "lamp-rod",
        primitive: "cylinder",
        parent: "lamp-base",
        location: [0, -0.12, 0.13],
        tableLocation: [0, -0.12, 0.13],
        dimensions: [0.03, 0.03, 0.2],
        rotationDeg: [0, 0, 0],
      },
      {
        ...added("lamp-shade", "cone", [0, -0.12, 0.25], [0.16, 0.16, 0.1]),
        parent: "lamp-base",
      },
    ],
  };
  const grounded = scoreLevel(level, groundedSnap);
  assert.equal(grounded.passed, true);
  assert.equal(grounded.score, 1);
  const shade = groundedSnap.added[2];
  shade.parent = null;
  assert.equal(scoreLevel(level, groundedSnap).passed, false);
  shade.parent = "lamp-base";
  shade.location[2] += 0.10;
  const floatingShade = scoreLevel(level, groundedSnap);
  assert.equal(floatingShade.passed, false);
  assert.match(floatingShade.terms.find((term) => term.id === "shade-joint").advice, /太高/);
});

test("画室侧视必须实际隐藏右墙，旧快照提示重查，前视和顶视照常", () => {
  const level = batch4.find((item) => item.id === "studio-02-identify");
  const current = snapshot();
  current.viewportCardinal = "side";
  current.studioObservation = { objects: [], selectedRole: null };
  const check = (stepId) => scoreLevel(level, current, { stepId });
  assert.match(check("side").terms[1].advice, /重新检查/);
  current.studioObservation.wallRightVisible = true;
  assert.equal(check("side").passed, false);
  assert.match(check("side").terms[1].advice, /眼睛图标.*按 H/);
  current.studioObservation.wallRightVisible = false;
  assert.equal(check("side").passed, true);
  current.studioObservation.wallRightVisible = true;
  assert.equal(check("side").passed, false);
  for (const view of ["front", "top"]) {
    current.viewportCardinal = view;
    assert.equal(check(view).passed, true);
    assert.equal(check("side").passed, false);
  }
});

test("窗光示例通过，灯背向静物时给出重新朝向的反馈", () => {
  const level = batch3.find((item) => item.id === "light-06-real-source");
  const current = snapshot();
  current.added = [added("subject-cube", "cube", [-0.30, 0.105, 0.12], [0.24, 0.24, 0.24])];
  const light = {
    type: "AREA", location: [-0.55, -0.45, 0.45], color: [0.90, 0.95, 1],
    energy: 40, direction: [0.36, 0.80, -0.47],
  };
  current.lights = { "key-light": light };
  const check = () => scoreLevel(level, current, { intentId: "window" });
  assert.equal(check().passed, true);
  const wrongType = scoreLevel(level, current, { intentId: "desk-lamp" });
  assert.match(wrongType.terms.find((term) => term.id === "type").advice, /切换为「点光」/);
  light.type = "SPOT";
  assert.match(check().terms.find((term) => term.id === "type").advice, /切到「面光」/);
  light.type = "AREA";
  light.direction = light.direction.map((component) => -component);
  assert.equal(check().passed, false);
  assert.match(check().terms.find((term) => term.id === "aim").advice, /照向静物|朝向静物/);
});

test("主光 40 瓦时 15～25 瓦含两端，过暗和过亮各有修正", () => {
  const level = batch3.find((item) => item.id === "light-07-contrast");
  const current = snapshot();
  const fill = { energy: 15 };
  current.lights = { "key-light": { energy: 40 }, "fill-light": fill };
  const check = (intentId = "soft") => scoreLevel(level, current, { intentId });
  for (const watts of [15, 20, 25]) {
    fill.energy = watts;
    assert.equal(check().passed, true);
  }
  fill.energy = 14;
  assert.equal(check().passed, false);
  assert.match(check().terms[0].advice, /太暗/);
  fill.energy = 26;
  assert.equal(check().passed, false);
  assert.match(check().terms[0].advice, /太亮/);
  for (const watts of [3, 6, 8]) {
    fill.energy = watts;
    assert.equal(check("strong").score, 1);
    assert.equal(check("soft").passed, false);
  }
  for (const watts of [2, 9, 12, 20]) {
    fill.energy = watts;
    assert.equal(check("strong").passed, false);
  }
  assert.equal(check("soft").score, 1);
  assert.equal(scoreLevel(level, current).score, 1);
  fill.energy = 12;
  assert.equal(check("soft").passed, false);
  current.lights["key-light"].energy = 1000;
  fill.energy = 500;
  assert.equal(check("soft").passed, false);
});

test("配材质只接受三个指定角色及各自正确的质感", () => {
  const level = batch3.find((item) => item.id === "material-05-assign");
  const current = snapshot();
  const materials = [
    { value: .4, roughness: .7, metallic: 0, transmission: 0 },
    { value: .4, roughness: .25, metallic: 1, transmission: 0 },
    { value: .4, roughness: .1, metallic: 0, transmission: 1 },
  ];
  current.added.forEach((item, index) => { item.material = materials[index]; });
  const check = () => scoreLevel(level, current);
  assert.equal(check().passed, false);
  ["jar", "middle", "cup"].forEach((role, index) => { current.added[index].role = role; });
  assert.equal(check().passed, true);
  [current.added[1].material, current.added[2].material] = [materials[2], materials[1]];
  assert.equal(check().passed, false);
  current.added.forEach((item) => { item.material = { ...materials[0] }; });
  assert.equal(check().terms.find((term) => term.id === "distinct").value, 1);
  assert.equal(check().passed, false);
});

test("成图接受横幅与竖幅，每件都需要留在安全画框内", () => {
  const level = batch4.find((item) => item.id === "space-05-finish");
  const current = snapshot();
  current.cameraAlignDeg = 0;
  current.added = [
    added("front", "cube", [-.8, -2, 2], [.4, .4, .4]),
    added("middle", "uv_sphere", [0, 0, 2], [.4, .4, .4]),
    added("back", "cylinder", [.8, 2, 2], [.4, .4, .4]),
  ];
  const settings = current.cameras["camera-main"];
  for (const [aspect, x, y] of [[16 / 9, .5, .28], [9 / 16, .28, .5]]) {
    settings.aspect = aspect;
    settings.projection = { type: "PERSP", min: [-x, -y], max: [x, y] };
    assert.equal(scoreLevel(level, current).passed, true);
    for (const item of current.added) {
      const [originalX] = item.location;
      item.location[0] = 20;
      const cropped = scoreLevel(level, current);
      assert.equal(cropped.passed, false);
      assert.match(cropped.terms.find((term) => term.id === `${item.role}-margin`).advice, /画框/);
      item.location[0] = originalX;
    }
  }
});

test("从位置卡折返大小卡，锁定相机使用本卡的起始姿态", () => {
  const { levels } = JSON.parse(readFileSync(new URL("../studio-frame.levels.json", import.meta.url)));
  const size = levels.find(level => level.id === "composition-01-how-big");
  const where = levels.find(level => level.id === "composition-02-where");
  const firstOpen = { objects: { "camera-main": where.start["camera-main"] } };
  const current = {
    added: size.setup.objects,
    objects: { "camera-main": size.start["camera-main"] },
    cameras: { "camera-main": { ...size.start.cameras["camera-main"], lens: 75 } },
  };
  assert.equal(checkAdjust(size, current, firstOpen).passed, true);
  current.objects = firstOpen.objects;
  assert.equal(checkAdjust(size, current, firstOpen).passed, false);
});

test("同一组陈列物切换构图风格，示例满分，其他风格不会继承成绩", () => {
  const book = JSON.parse(readFileSync(new URL("../studio-frame.levels.json", import.meta.url)));
  const [size, position] = book.levels.filter(level => level.id.startsWith("composition-"));
  for (const [card, settings] of [
    [size, [["balanced", 75], ["open", 42], ["full", 94]]],
    [position, [[["center", "even"], 2.4], [["left", "even"], -6], [["right", "even"], 11]]],
  ]) {
    const initial = {
      objects: { "camera-main": structuredClone(card.start["camera-main"]) },
      cameras: structuredClone(card.start.cameras),
      added: card.setup.objects,
    };
    const scene = structuredClone(initial);
    for (const [intent, number] of [...settings, settings[0]]) {
      if (card === size) scene.cameras["camera-main"].lens = number;
      else scene.objects["camera-main"].rotationQuaternion = fromEulerDeg([75.5, 0, number]);
      for (const [target] of settings) {
        const result = scoreLevel(card, scene, { initialSnapshot: initial, intentId: target });
        assert.equal(result.passed, intent === target, JSON.stringify([card.id, number, target, result]));
        if (intent === target) assert.equal(result.score, 1);
      }
    }
    assert.equal(scoreLevel(card, scene, { initialSnapshot: initial }).passed, true);
  }
});

test("02-2 和 02-3 拒绝画面前方的多余遮挡物，并保持原构图意图", () => {
  const catalog = JSON.parse(readFileSync(new URL("../studio-frame.levels.json", import.meta.url)));
  for (const [id, intentId] of [
    ["composition-01-how-big", "balanced"],
    ["composition-02-where", ["center", "even"]],
  ]) {
    const level = catalog.levels.find((card) => card.id === id);
    const current = {
      added: structuredClone(level.setup.objects),
      objects: { "camera-main": structuredClone(level.start["camera-main"]) },
      cameras: structuredClone(level.start.cameras),
    };
    const initialSnapshot = structuredClone(current);
    if (id === "composition-01-how-big") current.cameras["camera-main"].lens = 75;
    else current.objects["camera-main"].rotationQuaternion = fromEulerDeg([75.5, 0, 2.4]);
    const check = () => scoreLevel(level, current, { initialSnapshot, intentId });
    assert.equal(check().passed, true);
    if (id === "composition-01-how-big") {
      const advice = (intentId) => scoreLevel(level, current, { initialSnapshot, intentId }).terms[0].advice;
      assert.match(advice("full"), /「饱满」.*焦距往上调/);
      assert.match(advice("open"), /「疏朗」.*焦距往下调/);
    }
    const blocker = added(null, "cube", [0, -0.36, 0.275], [0.50, 0.12, 0.55]);
    current.added.push(blocker);
    assert.equal(check().passed, false);
    assert.match(check().terms.find((item) => item.id === "clear-subjects").advice, /移出画面/);
    current.outside = [current.added.pop()];
    assert.equal(check().passed, false);
    blocker.location[0] = 2;
    assert.equal(check().passed, true);
  }
});

test("同台侧窗和台灯各有灯位、灯型及冷暖目标，切回默认及旧档仍可满分", () => {
  const level = batch3.find(item => item.id === "light-06-real-source");
  const current = snapshot();
  current.added = [added("subject-cube", "cube", [-.30, .105, .12], [.24, .24, .24])];
  const window = { type: "AREA", location: [-.55, -.45, .45], color: [.9, .95, 1], energy: 40, direction: [.36, .80, -.47] };
  const desk = { type: "POINT", location: [.05, -.25, .47], color: [1, .85, .65], energy: 80, direction: [0, 0, -1] };
  const grade = intentId => scoreLevel(level, current, { intentId });
  for (const [intent, light, other] of [["window", window, "desk-lamp"], ["desk-lamp", desk, "window"], ["window", window, "desk-lamp"]]) {
    current.lights = { "key-light": light };
    assert.equal(grade(intent).score, 1);
    assert.equal(grade(other).passed, false);
  }
  assert.equal(grade(undefined).score, 1);
  current.lights["key-light"] = { ...desk, color: [1, 1, 1] };
  assert.equal(grade("desk-lamp").passed, false);
  assert.match(grade("desk-lamp").terms.find(term => term.id === "warmth").advice, /0.65/);
});
