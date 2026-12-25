import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyPatch, checkAdjust, checkSetup, quantity, resolveLevel, scoreLevel } from "./score.mjs";
import { fromEulerDeg } from "./score-placement.mjs";

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const levelsById = file => new Map(load(`../${file}.levels.json`).levels.map(level => [level.id, level]));
const [batch3, batch4, modeling, frame] = ["batch3", "batch4", "modeling", "studio-frame"].map(levelsById);
const { referenceSubjects } = load("../studio-frame.levels.json");
const added = (role, primitive, location, dimensions, rotationDeg = [0, 0, 0]) =>
  ({ name: role, role, primitive, location, dimensions, rotationDeg });
const placed = (name, role, primitive, location, dimensions, extra = {}) =>
  ({ ...added(role, primitive, location, dimensions), name, tableLocation: location.slice(), ...extra });
const camera = { location: [0, -8, 2], rotationQuaternion: fromEulerDeg([90, 0, 0]), scale: [1, 1, 1] };
const cameraSettings = { lens: 35, sensorWidth: 36, aspect: 1 };
const objects = [
  added("cube", "cube", [0, 0, 2], [2, 2, 2]),
  added("sphere", "uv_sphere", [0, -2, 2], [2, 2, 2]),
  added("cylinder", "cylinder", [0, 0, 4], [1, 1, 2]),
];
const scene = { objects: {} };
const snapshot = (parts = structuredClone(objects)) => ({
  objects: { "camera-main": structuredClone(camera) },
  cameras: { "camera-main": { ...cameraSettings } },
  added: parts,
});
const scoreSpec = (id, term, scoring = {}) => ({
  id,
  scoring: { passScore: 1, stars: [], terms: [{ weight: 1, ...term }], ...scoring },
});
const testLight = (type, energy, color, size, location) => ({ type, energy, color, size, location });
const roomCube = () => added("subject-cube", "cube", [-0.3, 0.105, 0.12], [0.24, 0.24, 0.24]);
const windowLight = () => ({
  type: "AREA",
  energy: 40,
  color: [0.9, 0.95, 1],
  location: [-0.55, -0.45, 0.45],
  direction: [0.36, 0.8, -0.47],
});
const grade = (level, current) => (options) => scoreLevel(level, current, options);
const termOf = (result, id) => result.terms.find((term) => term.id === id);
const pass = (result, expected, context) => assert.equal(result.passed, expected, context);
const cameraConfig = (current) => current.cameras["camera-main"];

function expectFields(actual, expected, context) {
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(actual[key], value, context ? `${context}: ${key}` : key);
  }
}

function expectSteps(check, expected) {
  for (const [stepId, passed] of Object.entries(expected)) {
    assert.equal(check({ stepId }).passed, passed, stepId);
  }
}
const clay = { value: 0.2, roughness: 0.8, metallic: 0, transmission: 0 };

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

const measurements = [
  ["view.faceAngle 区分正对和转过 45°", "view.faceAngle", { object: "cube" }, 45,
    current => { current.added[0].rotationDeg[2] = 45; }],
  ["camera.pitch 量出水平和俯拍 30°", "camera.pitch", {}, 30,
    current => { current.objects["camera-main"].rotationQuaternion = fromEulerDeg([60, 0, 0]); }],
  ["pair.contact 量出上下两面接实和悬空", "pair.contact", { of: ["cylinder", "cube"] }, 0.2,
    current => { current.added[2].location[2] += 0.2; }],
  ["pair.axisAligned 量出两形体的中心轴偏移", "pair.axisAligned", { of: ["cylinder", "cube"] }, 0.2,
    current => { current.added[2].location[0] += 0.2; }],
];
for (const [title, name, term, expected, change] of measurements) {
  test(title, () => {
    near(read(name, term), 0);
    const current = snapshot();
    change(current);
    near(read(name, term, current), expected);
  });
}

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
  const pairs = [["overlap", "frame.overlap", ["sphere", "cube"], 0.5],
    ["contact", "pair.contact", ["cylinder", "cube"], 0.1]];
  const level = {
    id: "sample",
    scene,
    setup: { objects },
    adjust: { limits: { sphere: { maxOffset: 0.5 }, "camera-main": { rotateDeg: 20, lens: [18, 120] } } },
    scoring: {
      passScore: 0.8,
      stars: [],
      terms: pairs.map(([id, quantity, of, target]) => ({
        id, kind: "band", quantity, of, target, weight: 1, advice,
      })),
    },
  };
  const initialSnapshot = snapshot();
  const check = () => scoreLevel(level, current, { initialSnapshot });
  for (const [i, tip] of [advice.high, advice.low].entries()) assert.equal(check().terms[i].advice, tip);
  current.added[1].location[0] = 0.75;
  const result = check();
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
  cameraConfig(current).lens = 15;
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
  const { issues } = checkAdjust(level, current, snapshot());
  assert.deepEqual(
    issues.map(({ role, field, code, direction }) => [role, field, code, direction]),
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
  for (const [field, passed] of [["location", true], ["dimensions", false]]) {
    assert.equal(checkSetup(setup, current, { roles: ["cube"], fields: [field] }).passed, passed, field);
  }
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
        { id: "ratio", kind: "band", quantity: "object.proportion", object: "cylinder", target: 1, zero: 1, weight: 1 },
      ],
    },
  };
  pass(scoreLevel(level, current), false);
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
  for (const [name, term, expected] of [
    ["profile", { profile }, 0.03],
    ["vertexCount", {}, 96],
    ["dimensions", { axis: "z" }, 2],
    ["dimensions", { dimensions: [1, 0.95, 2] }, 0.05],
    ["bevelled", {}, 1],
  ]) {
    const actual = read(`mesh.${name}`, { object: "cylinder", ...term }, current);
    if (name === "profile" || term.dimensions) near(actual, expected);
    else assert.equal(actual, expected, name);
  }
  const level = {
    ...scoreSpec("pot", {
      id: "silhouette",
      kind: "band",
      quantity: "mesh.profile",
      object: "cylinder",
      profile,
      target: 0,
      tol: 0.01,
      zero: 0.04,
    }),
    scene,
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
  pass(scoreLevel(level, current), true);
  mesh.mesh.profile.pop();
  pass(scoreLevel(level, current), false);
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

test("花瓶概括只数没有角色的基本体，外框贴着素材", () => {
  const current = snapshot();
  current.added.push({
    ...added(null, "asset-vase", [0, 0, 0.1], [0.12, 0.12, 0.2]),
    name: "花瓶",
  });
  const block = current.added[0];
  block.role = null;
  block.location = [0, 0, 0.1];
  block.dimensions = [0.12, 0.12, 0.2];
  assert.equal(read("group.count", { primitives: ["cube", "uv_sphere", "cylinder", "cone"] }, current), 1);
  near(read("group.fit", { object: "asset-vase" }, current), 0);
});

test("04-4 按坐标并排的球腹与柱颈满分，重叠、空台和过大体块不通过", () => {
  const level = modeling.get("structure-04-bull");
  const vase = added("asset-vase", "asset-vase", [0.68, 0.14, 0.10], [0.14, 0.14, 0.20]);
  const belly = added(null, "uv_sphere", [0.44, 0.14, 0.075], [0.14, 0.14, 0.15]);
  const neck = added(null, "cylinder", [0.44, 0.14, 0.17], [0.062, 0.062, 0.06]);
  const grade = (...parts) => scoreLevel(level, snapshot([vase, ...parts]));
  const sideBySide = grade(belly, neck);
  expectFields(sideBySide, { score: 1, passed: true });
  const overlapping = [belly, neck].map((part) => ({
    ...part,
    location: [vase.location[0], ...part.location.slice(1)],
  }));
  assert.equal(grade().score, 0);
  for (const [reason, ...parts] of [
    ["重叠", ...overlapping],
    ["单块", added(null, "cube", [0.44, 0.14, 0.1], [0.14, 0.14, 0.2])],
    ["方颈", belly, { ...neck, primitive: "cube" }],
    ["颈偏移", belly, { ...neck, location: [0.5, 0.14, 0.17] }],
    ["过大", added(null, "cube", [0.44, 0.14, 0.2], [0.48, 0.48, 0.4])],
    ["双份", belly, neck, belly, neck],
  ]) {
    assert.equal(grade(...parts).passed, false, reason);
  }
});

test("灯光种类、正交和材质旋钮按快照读数", () => {
  const current = snapshot();
  current.lights = { "key-light": { type: "SPOT", energy: 40, color: [1, 0.8, 0.4], size: 0.5 } };
  current.viewport = "ORTHO";
  current.added[2].role = "jar";
  current.added[2].material = { ...clay };
  current.added[2].mesh = {
    vertexCount: 1,
    faceCount: 1,
    bevelled: false,
    smooth: true,
    profile: Array(17).fill(0.1),
  };
  const primary = { light: "key-light" };
  for (const [name, term, value] of [
    ["light.type", primary, 2],
    ["light.energy", primary, 40],
    ["view.orthographic", {}, 1],
    ["material.value", { object: "jar" }, 0.2],
    ["mesh.smooth", { object: "jar" }, 1],
    ["material.assigned", {}, 1],
  ]) assert.equal(read(name, term, current), value, name);
  near(read("light.warmth", primary, current), 0.6);
  current.lights["辅光"] = { type: "AREA", energy: 20, color: [1, 1, 1], size: 1 };
  current.lights["fill-light"] = current.lights["辅光"];
  assert.equal(read("keyFillRatio", { key: "key-light", fill: "fill-light" }, current), 2);
  current.viewportCardinal = "top";
  assert.equal(read("view.cardinal", { cardinal: "top" }, current), 1);
  cameraConfig(current).dof = { enabled: true, focus: "middle", aperture: 2.8 };
  current.cameraAlignDeg = 3;
  for (const [name, expected] of Object.entries({
    focus: 1, dofEnabled: 1, aperture: 2.8, align: 3, aspect: 1,
  })) {
    assert.equal(read(`camera.${name}`, name === "focus" ? { focus: "middle" } : {}, current), expected, name);
  }
});

test("真实光源有新灯时读新灯，没有新灯时读主光", () => {
  const current = snapshot();
  current.added[0].role = "subject-cube";
  current.added[0].location = [0, 0, 0.1];
  const term = { light: "student-or-key" };
  current.lights = { "key-light": testLight("POINT", 10, [1, 1, 1], 0.1, [0, -1, 0.5]) };
  assert.equal(read("light.type", term, current), 0);
  assert.equal(read("light.energy", term, current), 10);
  current.lights["点光.001"] = testLight("AREA", 40, [0.7, 0.75, 0.9], 0.8, [0, -0.4, 1.2]);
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

test("无 scene 配置的第三批关卡判分不抛 groundPlaneZ，花瓶概括优先使用真实 bounds", () => {
  const current = snapshot();
  const bounds = { min: [-0.06, -0.06, 0], max: [0.06, 0.06, 0.25] };
  const dimensions = [0.12, 0.12, 0.25];
  current.added.push({ ...added(null, "asset-vase", [0, 0, 0], dimensions), name: "花瓶", bounds });
  Object.assign(current.added[0], { role: null, location: [0, 0, 0.125], dimensions, bounds });
  near(read("group.fit", { object: "asset-vase" }, current), 0);

  current.added[2].role = "jar";
  current.added[2].material = { ...clay };
  const levelWithoutScene = scoreSpec(
    "material-01-value",
    {
      id: "value",
      kind: "atLeast",
      quantity: "material.value",
      object: "jar",
      max: 0.35,
      zero: 0.8,
    },
    { hardFloor: 1, stars: [{ stars: 1, minScore: 1, title: "调深了" }] },
  );
  const result = scoreLevel(levelWithoutScene, current);
  expectFields(result, { passed: true, score: 1 });
});

const cubeSetup = { objects: [added("subject-cube", "cube", [-0.1625, 0, 0.125], [0.25, 0.25, 0.25])] };
const outsideCube = (role, location, dimensions, withTable = true) => ({
  added: [],
  outside: [{ name: "立方体", primitive: "cube", role, location, dimensions,
    ...(withTable && { tableLocation: location.slice() }) }],
});
const clippedCube = role => outsideCube(role, [-0.1625, 0, 0.0125], [0.25, 0.25, 0.25]);
const cubeLocation = { roles: ["subject-cube"], fields: ["location"] };

test("尺寸已接近目标但 Z 穿出台面时，仍然报出位置偏差", () => {
  const clipped = checkSetup(cubeSetup, clippedCube(null), cubeLocation);
  const height = clipped.items.find((item) => item.field === "location" && item.axis === "z");
  assert.equal(height.value, 0.0125);
  assert.equal(height.target, 0.125);
  assert.ok(Math.abs(height.delta + 0.1125) < 1e-9);
  assert.equal(
    clipped.items.find((item) => item.field === "primitive")?.outOfBounds,
    undefined,
  );

  const oversized = checkSetup(cubeSetup, outsideCube(null, [0, 0, 1], [2, 2, 2], false), cubeLocation);
  assert.equal(oversized.items.find((item) => item.field === "primitive")?.outOfBounds, true);
});

test("第 1 步已绑定的方体穿到 Z=0.0125 时，报位置差而不是没有立方体", () => {
  const report = checkSetup(cubeSetup, clippedCube("subject-cube"));
  assert.equal(report.items.some((item) => item.field === "primitive"), false);
  const height = report.items.find((item) => item.field === "location" && item.axis === "z");
  assert.equal(height.value, 0.0125);
  assert.equal(height.target, 0.125);
  assert.equal(height.ok, false);
  assert.equal(report.items.find((item) => item.field === "location" && item.axis === "x").ok, true);
  assert.equal(report.items.find((item) => item.field === "dimensions" && item.axis === "x").ok, true);
});

const perspectiveBox = () => added("perspective-box", "cube", [0, 0, 0.07], [0.24, 0.16, 0.14]);

test("03 正对的建筑方盒得满分，普通方体不能替代建筑方盒", () => {
  const level = batch3.get("perspective-01-face");
  const current = snapshot();
  current.added = [{ ...perspectiveBox(), name: "建筑方盒" }];
  const correct = scoreLevel(level, current);
  expectFields(correct, { score: 1, passed: true });
  current.added[0].rotationDeg[2] = 18;
  pass(scoreLevel(level, current), false);

  current.added[0].role = "subject-cube";
  const missing = scoreLevel(level, current);
  expectFields(missing, { score: 0, passed: false });
  const term = missing.terms[0];
  assert.equal(term.reasons[0].code, "object_missing");
  assert.match(term.advice, /找不到建筑方盒/);
  assert.match(term.advice, /Ctrl\+Z.*重新开始/);
});

test("透视起点不能直接通过，俯拍需方向正确且建筑完整入画", () => {
  const current = snapshot([perspectiveBox()]);
  const box = current.added[0];
  const camera = current.objects["camera-main"];
  camera.location = [0, -.56, .19];
  current.cameras["camera-main"] = { lens: 36, sensorWidth: 36, aspect: 4 / 3 };
  const corner = batch3.get("perspective-02-corner");
  pass(scoreLevel(corner, current), false);
  for (const angle of [-45, 45]) {
    box.rotationDeg[2] = angle;
    pass(scoreLevel(corner, current), true);
  }
  const pitch = batch3.get("perspective-03-pitch");
  current.viewport = "PERSP";
  current.perspectiveSubjectVisible = true;
  for (const [x, expected] of [[87, false], [110, false], [72, false], [55, false], [20, true]]) {
    current.verticalPointVisible = x === 20 || x === 110;
    current.viewportRotation = fromEulerDeg([x, 0, 0]);
    pass(scoreLevel(pitch, current), expected, String(x));
  }
  current.viewportRotation = fromEulerDeg([20, 0, 0]);
  current.perspectiveSubjectVisible = false;
  pass(scoreLevel(pitch, current), false);
  current.perspectiveSubjectVisible = true;
  for (const mode of ["ORTHO", "CAMERA"]) {
    current.viewport = mode;
    pass(scoreLevel(pitch, current), false);
  }
});

test("03 模型被删除后，俯拍和用户正交均不能给空台得分", () => {
  const current = snapshot();
  current.objects["camera-main"].rotationQuaternion = fromEulerDeg([65, 0, 0]);
  current.viewport = "ORTHO";
  current.added = [];
  for (const id of ["perspective-03-pitch", "perspective-04-ortho"]) {
    const result = scoreLevel(batch3.get(id), current);
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
    assert.equal(result.terms[0].reasons[0].code, "object_missing");
  }
});

test("03-4 正交观察需要看到建筑，视口空白或缺少可见证据都拒绝", () => {
  const level = batch3.get("perspective-04-ortho");
  const current = snapshot();
  current.added = [perspectiveBox()];
  current.viewport = "ORTHO";
  const check = grade(level, current);
  for (const [visible, passed] of [[undefined, false], [false, false], [true, true]]) {
    if (visible !== undefined) current.orthographicSubjectVisible = visible;
    const result = check();
    pass(result, passed, `可见证据：${visible}`);
    if (visible === false) assert.match(result.terms[1].advice, /移回画面/);
  }
  current.viewport = "PERSP";
  pass(check(), false);
});

test("04-2 接受虚线范围内的不同大小，须有鼓腹、收口和真实凹口", () => {
  const level = modeling.get("structure-02-jar");
  const profile = Array.from({ length: 17 }, (_, i) => .05 + .03 * Math.sin(i * Math.PI / 16));
  const jar = added("jar", "cylinder", [0.28, -0.04, 0.11], [0.16, 0.16, 0.22]);
  jar.mesh = { smooth: true, recessedRim: true, profile: profile.slice() };
  const current = snapshot([jar]);
  pass(scoreLevel(level, current), true);
  jar.tableBounds = { min: [.2, -.12, -.001809], max: [.36, .04, .218191] };
  pass(scoreLevel(level, current), true);
  for (const [bottom, hint] of [[-.01, /向上提/], [.012, /向下移/]]) {
    jar.tableBounds.min[2] = bottom;
    const misses = scoreLevel(level, current).terms.filter(term => term.hit < 1);
    assert.deepEqual(misses.map(term => term.id), ["table-bottom"]);
    assert.match(misses[0].advice, hint);
  }
  jar.tableBounds.min[2] = 0;
  jar.mesh.profile.fill(0.075);
  const cylinder = scoreLevel(level, current);
  assert.equal(cylinder.passed, false);
  assert.match(termOf(cylinder, "jar-shape").advice, /中间一圈/);
  pass(scoreLevel(level, current, { stepId: "smooth" }), false);
  jar.mesh.profile = profile;
  jar.mesh.recessedRim = false;
  pass(scoreLevel(level, current), false);
  jar.mesh.recessedRim = true;
  pass(scoreLevel(level, current), true);
});

test("04-3 只收左区贴台且左侧长边确实倒角的书", () => {
  const level = modeling.get("structure-03-book");
  const book = added("book", "cube", [-0.24, 0.04, 0.015], [0.16, 0.22, 0.03]);
  book.tableBounds = { min: [-0.32, -0.07, 0], max: [-0.16, 0.15, 0.03] };
  book.mesh = { bevelled: true, leftSpine: true };
  const cases = {
    贴台: {},
    右侧: { location: [0.24, 0.04, 0.015] },
    悬空: { tableBounds: { ...book.tableBounds, min: [-0.32, -0.07, 0.012] } },
    缺少左倒角: { mesh: { bevelled: true, leftSpine: false } },
    转向: { rotationDeg: [0, 0, 180] },
  };
  for (const [label, changes] of Object.entries(cases)) {
    pass(scoreLevel(level, snapshot([{ ...book, ...changes }])), label === "贴台", label);
  }
  pass(scoreLevel(level, snapshot([{ ...book, location: [-0.28, 0.02, 0.017],
    dimensions: [.18, .25, .034], rotationDeg: [0, 0, 15] }])), true, "适度改变大小、摆位和方向");
});

test("05-1 正确影位也必须有主光，旧光影关同样拦灭灯", () => {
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

test("07-2 留缝和相切均需调整，遮住罐身下部即可通过", () => {
  const level = batch4.get("space-02-overlap");
  const current = snapshot();
  cameraConfig(current).projection = { type: "ORTHO", min: [-4, -4], max: [4, 4] };
  const book = added("front", "cube", [-1.48, -2, 1.65], [1, 1, 0.8]);
  current.added = [book, added("middle", "cylinder", [0, 0, 2], [2, 2, 2])];
  for (const [x, passed] of [[-1.48, false], [-1.7, false], [-0.8, true], [0, true]]) {
    book.location[0] = x;
    const result = scoreLevel(level, current);
    pass(result, passed, "book X=" + x);
    if (x === -1.48) assert.match(result.terms[0].advice, /向右挪/);
  }
  book.dimensions[0] = 2;
  pass(scoreLevel(level, current), false, "书遮住罐身四成");
});

test("REQ-010 PQA1: light-04-three-planes 主光停在初始位必判不通过，移到侧面 100% 通过", () => {
  const level = batch3.get("light-04-three-planes");
  assert.ok(level);

  const makeLightSnap = location => {
    const current = snapshot([placed("立方体", "subject-cube", "cube", [0, 0, 0.07], [0.24, 0.16, 0.14])]);
    current.objects["key-light"] = { location, rotationQuaternion: [1, 0, 0, 0], scale: [1, 1, 1] };
    current.lights = { "key-light": testLight("AREA", 40, [1, 1, 1], 0.6, location) };
    return current;
  };

  const expectedAdvice = /G 再按 X.*右侧.*G 再按 Z.*降低灯位/;

  for (const [move, location] of [
    ["初始位置", [-0.45, -0.48, 0.735]],
    ["仅移动 0.10m", [-0.55, -0.48, 0.735]],
  ]) {
    const result = scoreLevel(level, makeLightSnap(location));
    const moved = termOf(result, "moved");
    pass(result, false, move);
    if (move === "初始位置") {
      assert.equal(result.hardOk, false);
      assert.ok(moved);
      assert.equal(moved.hit, 0);
    }
    assert.match(moved.advice, expectedAdvice, move);
  }
  pass(scoreLevel(level, makeLightSnap([-0.35897, -0.48, 0.38155])), true, "从初始灯位向右移并降低主光");
  const side = scoreLevel(level, makeLightSnap([-1.2, -0.545, 0.8]));
  expectFields(side, { passed: true, score: 1, stars: 1 });
  const working = makeLightSnap([0.45, -0.45, 0.55]);
  const check = grade(level, working);
  expectSteps(check, { "move-light": true, "mark-planes": false });
  working.viewport = "CAMERA";
  expectSteps(check, { "mark-planes": true });
  working.lights["key-light"].energy = 0;
  expectSteps(check, { "move-light": false, "mark-planes": false });
});

test("摆静物允许自由缩放和落点变化，拦截越界、悬空、深穿插、重叠与缺件", () => {
  const level = modeling.get("composition-00-place");
  const [cubeRole, sphereRole] = level.sceneGuide.objects;
  const make = (scale = 1, shift = 0) => snapshot(level.sceneGuide.objects.map(
    ({ role, primitive, location, dimensions }) => placed(
      role, role, primitive, [location[0] + shift, location[1], location[2] * scale],
      dimensions.map((size) => size * scale), { tableBounds: { min: [0, 0, 0] } },
    ),
  ));
  for (const scale of [.75, .86, 1, 1.1, 1.25]) {
    const current = make(scale, .04);
    current.added[0].rotationDeg[2] = 22;
    current.added.forEach((item) => { item.location = item.location.map((value) => value + 2); });
    pass(scoreLevel(level, current), true, scale);
  }
  for (const [id, change, advice] of [
    ["cube-zone", ({ added }) => { added[0].tableLocation[0] -= cubeRole.radius + .01; }, /左侧.*虚线圈/],
    ["sphere-zone", ({ added }) => { added[1].tableLocation[1] -= sphereRole.radius + .01; }, /右前方.*虚线圈/],
    ["cube-ground", ({ added }) => { added[0].tableBounds.min[2] = .02; }, /向下移/],
    ["sphere-ground", ({ added }) => { added[1].tableBounds.min[2] = -.018; }, /向上拖蓝箭头/],
    ["sphere-ground", ({ added }) => { added[1].tableBounds.min[2] = .02; }, /向下拖蓝箭头/],
    ["separation", ({ added }) => {
      added[0].tableLocation[0] += .08;
      added[1].tableLocation[0] -= .08;
    }, /露出空隙/],
    ["sphere-shape", ({ added }) => { added.pop(); }, /Shift\+A/],
    ["cube-shape", ({ added }) => { added[0].dimensions[0] *= 1.19; }, /各方向大小接近/],
    ["sphere-shape", ({ added }) => { added[1].dimensions = [.26, .26, .26]; }, /按 S/],
    ["cube-shape", ({ added }) => { added.push({ ...added[0], role: null }); }, /只留一个/],
    ["cube-shape", (current) => { current.outside = [current.added.shift()]; }, /按 S 缩小/],
  ]) {
    const current = make();
    change(current);
    const result = scoreLevel(level, current);
    pass(result, false, id);
    assert.match(termOf(result, id).advice, advice);
    if (id === "separation") assert.ok(result.terms.filter(({ hit }) => hit < 1).every((item) => item.id === id));
  }
});

test("摆三层以相机深度保留自由横移，拦截顺序错、间距过小、悬空和缺件", () => {
  const level = batch4.get("space-01-layers");
  const make = (ys) => snapshot(level.sceneGuide.objects.map(({ role, primitive }, index) =>
    placed(role, role, primitive, [.16 - index * .14, ys[index], .08], [.16, .16, .16],
      { tableBounds: { min: [0, 0, 0] } })));
  for (const ys of [[-.28, -.02, .21], [-.37, -.15, .04], [-.21, .02, .19]]) {
    pass(scoreLevel(level, make(ys)), true, ys);
  }
  for (const [id, ys, change, advice] of [
    ["order", [.25, 0, -.25], () => {}, /书向台前拉.*花瓶向台后推/],
    ["order", [-.08, 0, .09], () => {}, /G 再按 Y/],
    ["middle-ground", [-.28, 0, .26], ({ added }) => { added[1].tableBounds.min[2] = .03; }, /向下移/],
    ["back-ground", [-.28, 0, .26], ({ added }) => { added[2].tableBounds.min[2] = -.02; }, /向上提/],
    ["order", [-.28, 0, .26], ({ added }) => { added.pop(); }, /后景静物/],
  ]) {
    const current = make(ys);
    change(current);
    const result = scoreLevel(level, current);
    pass(result, false, id);
    assert.match(termOf(result, id).advice, advice);
  }
});

test("台灯允许十种比例和摆位，按台面坐标检查圈边界、接合和唯一部件", () => {
  const level = modeling.get("structure-01-lamp-frame");
  const make = (scale, x) => snapshot(level.lampGuide.objects.map(({role, primitive, location, dimensions}, i) =>
    placed(role, role, primitive, [x, location[1], location[2] * scale], dimensions.map(v => v * scale),
      i ? {parent: "lamp-base"} : {})));
  const check = snap => scoreLevel(level, snap);
  for (let i = 0; i < 10; i++) assert.ok(check(make(.9 + i * .02, (i-5)*.01)).passed);
  const lamp = make(1.1, .06);
  for (const item of lamp.added) item.location = item.location.map(v => v + 2);
  assert.ok(check(lamp).passed);
  const edge = make(1, level.lampGuide.radius);
  assert.ok(check(edge).passed);
  edge.added[0].tableLocation[0] += .0001;
  assert.match(termOf(check(edge), "footprint").advice, /虚线圈/);
  for (const [delta, pass] of [[.006,true],[.0061,false],[-.0061,false]]) {
    const snap = make(1, 0);
    snap.added[1].tableLocation[2] += delta;
    assert.equal(check(snap).passed, pass);
  }
  for (const [index, field, value, id] of [
    [0, "tableLocation", [0, -.12, .009], "ground"],
    [1, "tableLocation", [.015, -.12, .13], "axis"],
    [2, "tableLocation", [0, -.12, .21], "shade-joint"],
    [2, "dimensions", [.21, .16, .1], "shade-shape"],
    [2, "rotationDeg", [180, 0, 0], "shade-shape"],
    [1, "parent", null, "parented"],
    [0, "renderVisible", false, "base-shape"],
  ]) {
    const snap = make(1, 0);
    snap.added[index][field] = value;
    const report = check(snap);
    assert.equal(report.passed, false, id);
    assert.ok(termOf(report, id).advice, id);
  }
  const extra = make(1, 0);
  extra.added.push({...extra.added[0],role:null});
  assert.match(termOf(check(extra), "base-shape").advice, /多个/);
  const outside = make(1, 0);
  outside.outside = [outside.added.pop()];
  assert.match(termOf(check(outside), "shade-shape").advice, /超出/);
});

test("P4: structure-01-lamp-frame 底座只改尺寸但 Z=0.4 悬空必判不通过并报位置偏差", () => {
  const level = modeling.get("structure-01-lamp-frame");
  assert.ok(level);

  const base = location => placed("立方体", "lamp-base", "cube", location, [0.14, 0.14, 0.03]);
  const rod = location => placed("圆柱", "lamp-rod", "cylinder", location, [0.03, 0.03, 0.2], { parent: "lamp-base" });
  const floatingSnap = snapshot([base([0, 0, 0.4]), rod([0, 0, 0.515])]);
  const floating = scoreLevel(level, floatingSnap);
  expectFields(floating, { passed: false, hardOk: false });
  const locTerm = termOf(floating, "ground");
  assert.ok(locTerm);
  assert.equal(locTerm.hit, 0);
  assert.ok(locTerm.deltaCm >= 35, `应报出明显位置偏差，实际 ${locTerm.deltaCm}cm`);

  const groundedSnap = snapshot([
    base([0, -0.12, 0.015]), rod([0, -0.12, 0.13]),
    { ...added("lamp-shade", "cone", [0, -0.12, 0.25], [0.16, 0.16, 0.1]), parent: "lamp-base" },
  ]);
  const grounded = scoreLevel(level, groundedSnap);
  expectFields(grounded, { passed: true, score: 1 });
  const shade = groundedSnap.added[2];
  shade.parent = null;
  assert.equal(scoreLevel(level, groundedSnap).passed, false);
  shade.parent = "lamp-base";
  shade.location[2] += 0.10;
  const floatingShade = scoreLevel(level, groundedSnap);
  assert.equal(floatingShade.passed, false);
  assert.match(termOf(floatingShade, "shade-joint").advice, /太高/);
});

test("画室侧视必须实际隐藏右墙，旧快照提示重查，前视和顶视照常", () => {
  const level = batch4.get("studio-02-identify");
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
  const level = batch3.get("light-06-real-source");
  const current = snapshot();
  current.added = [roomCube()];
  const light = windowLight();
  current.lights = { "key-light": light };
  const check = () => scoreLevel(level, current, { intentId: "window" });
  assert.equal(check().passed, true);
  const wrongType = scoreLevel(level, current, { intentId: "desk-lamp" });
  assert.match(termOf(wrongType, "type").advice, /切换为「点光」/);
  light.type = "SPOT";
  assert.match(check().terms.find((term) => term.id === "type").advice, /切到「面光」/);
  light.type = "AREA";
  light.direction = light.direction.map((component) => -component);
  assert.equal(check().passed, false);
  assert.match(check().terms.find((term) => term.id === "aim").advice, /照向静物|朝向静物/);
});

test("主光 40 瓦时 15～25 瓦含两端，过暗和过亮各有修正", () => {
  const level = batch3.get("light-07-contrast");
  const current = snapshot();
  const fill = { energy: 15 };
  current.lights = { "key-light": { energy: 40 }, "fill-light": fill };
  const check = (intentId = "soft") => scoreLevel(level, current, { intentId });
  for (const [watts, passes, advice] of [
    [15, true],
    [20, true],
    [25, true],
    [14, false, /太暗/],
    [26, false, /太亮/],
  ]) {
    fill.energy = watts;
    const result = check();
    assert.equal(result.passed, passes);
    if (advice) assert.match(result.terms[0].advice, advice);
  }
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
  for (const watts of [36, 39.9, 40.1, 44]) {
    current.lights["key-light"].energy = watts;
    fill.energy = watts / 2;
    assert.equal(check().passed, true);
  }
  current.lights["key-light"].energy = 1000;
  fill.energy = 500;
  assert.equal(check("soft").passed, false);
});

test("配材质只接受三个指定角色及各自正确的质感", () => {
  const level = batch3.get("material-05-assign");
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

test("景深示范的光圈值可通过，试焦书本后必须对准陶罐", () => {
  const current = snapshot();
  const check = (focus, aperture) => {
    cameraConfig(current).dof = { enabled: true, focus, aperture };
    return scoreLevel(batch4.get("space-03-depth-of-field"), current).passed;
  };
  assert.equal(check("front", 2.8), false);
  assert.equal(check("middle", 2.8), true);
  assert.equal(check("middle", 0.5), false);
});

test("成图接受横幅与竖幅，每件都需要留在安全画框内", () => {
  const level = batch4.get("space-05-finish");
  const current = snapshot();
  current.cameraAlignDeg = 0;
  current.added = [
    added("front", "cube", [-.8, -2, 2], [.4, .4, .4]),
    added("middle", "uv_sphere", [0, 0, 2], [.4, .4, .4]),
    added("back", "cylinder", [.8, 2, 2], [.4, .4, .4]),
  ];
  const settings = cameraConfig(current);
  for (const [aspect, x, y] of [[16 / 9, .5, .28], [9 / 16, .28, .5]]) {
    settings.aspect = aspect;
    settings.projection = { type: "PERSP", min: [-x, -y], max: [x, y] };
    pass(scoreLevel(level, current), true);
    for (const item of current.added) {
      const [originalX] = item.location;
      item.location[0] = 20;
      const cropped = scoreLevel(level, current);
      assert.equal(cropped.passed, false);
      assert.match(cropped.terms.find((term) => term.id === `${item.role}-margin`).advice, /框边.*向下移动鼠标.*3%/);
      item.location[0] = originalX;
    }
  }
});

function adjustComposition(card, snapshot, value) {
  if (card.id === "composition-01-how-big") snapshot.cameras["camera-main"].lens = value;
  else snapshot.objects["camera-main"].rotationQuaternion = fromEulerDeg([75.5, 0, value]);
}

test("从位置卡折返大小卡，锁定相机使用本卡的起始姿态", () => {
  const size = frame.get("composition-01-how-big");
  const where = frame.get("composition-02-where");
  const firstOpen = { objects: { "camera-main": where.start["camera-main"] } };
  const current = {
    added: referenceSubjects,
    objects: { "camera-main": size.start["camera-main"] },
    cameras: { "camera-main": { ...size.start.cameras["camera-main"], lens: 75 } },
  };
  assert.equal(checkAdjust(size, current, firstOpen).passed, true);
  current.objects = firstOpen.objects;
  assert.equal(checkAdjust(size, current, firstOpen).passed, false);
});

const compositionSnapshot = card => ({
  objects: { "camera-main": structuredClone(card.start["camera-main"]) },
  cameras: structuredClone(card.start.cameras),
  added: structuredClone(referenceSubjects),
});

test("同一组陈列物切换构图风格，示例满分，其他风格不会继承成绩", () => {
  const [size, position] = [...frame.values()].filter(level => level.id.startsWith("composition-"));
  for (const [card, settings] of [
    [size, [["balanced", 75], ["open", 42], ["full", 94]]],
    [position, [[["center", "even"], 2.4], [["left", "even"], -6], [["right", "even"], 11]]],
  ]) {
    const initial = compositionSnapshot(card);
    const scene = structuredClone(initial);
    for (const [intent, number] of [...settings, settings[0]]) {
      adjustComposition(card, scene, number);
      for (const [target] of settings) {
        const result = scoreLevel(card, scene, { initialSnapshot: initial, intentId: target });
        assert.equal(result.passed, intent === target, JSON.stringify([card.id, number, target, result]));
        if (intent === target) assert.equal(result.score, 1);
      }
    }
    assert.equal(scoreLevel(card, scene, { initialSnapshot: initial }).passed, true);
  }
});

test("02-1 的自由摆位保留到后续取景，取景不重判固定位姿", () => {
  const size = frame.get("composition-01-how-big");
  const current = compositionSnapshot(size);
  current.added = modeling.get("composition-00-place").sceneGuide.objects.map(
    ({ role, primitive, location, dimensions }) => placed(
      role, role, primitive, location, dimensions, { tableBounds: { min: [0, 0, 0] } },
    ),
  );
  assert.ok(scoreLevel(modeling.get("composition-00-place"), current).passed);
  // The calibrated medium view depends on the subject layout, so search the permitted lens range.
  assert.ok(Array.from({ length: 76 }, (_, index) => index + 24).some((lens) => {
    adjustComposition(size, current, lens);
    return scoreLevel(size, current, { intentId: "balanced" }).passed;
  }));
  assert.ok(checkAdjust(frame.get("composition-02-where"), {
    ...compositionSnapshot(frame.get("composition-02-where")), added: current.added,
  }).passed);
});

test("02-2 和 02-3 拒绝画面前方的多余遮挡物，并保持原构图意图", () => {
  for (const [id, intentId, value] of [
    ["composition-01-how-big", "balanced", 75],
    ["composition-02-where", ["center", "even"], 2.4],
  ]) {
    const level = frame.get(id);
    const current = compositionSnapshot(level);
    const initialSnapshot = structuredClone(current);
    adjustComposition(level, current, value);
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

test("按课堂给出的灯位、色值和瓦数能完成两种布光和主辅光练习", () => {
  const current = snapshot();
  current.added = [roomCube()];
  const linear = hex => hex.match(/../g).map(s => ((parseInt(s, 16) / 255 + 0.055) / 1.055) ** 2.4);
  for (const [intentId, type, size, energy, hex] of [
    ["window", "AREA", .5, 40, "F3F9FF"], ["desk-lamp", "POINT", .03, 80, "FFEDD3"],
  ]) {
    current.lights = { "key-light": { type, size, energy, color: linear(hex),
      location: [-.45, -.48, .535], direction: [.15, .585, -.615] } };
    assert.equal(scoreLevel(batch3.get("light-06-real-source"), current, { intentId }).passed, true);
  }
  for (const [intentId, energy] of [["soft", 20], ["strong", 6]]) {
    current.lights = { "key-light": { energy: 40 }, "fill-light": { energy } };
    assert.equal(scoreLevel(batch3.get("light-07-contrast"), current, { intentId }).passed, true);
  }
});

test("同台侧窗和台灯各有灯位、灯型及冷暖目标，切回默认及旧档仍可满分", () => {
  const level = batch3.get("light-06-real-source");
  const current = snapshot();
  current.added = [roomCube()];
  const window = windowLight();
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
  assert.match(grade("desk-lamp").terms.find(term => term.id === "warmth").advice, /偏冷.*暖黄/);
});

test("替代操作手法正向认可与反向防误判：编辑模式/应用变换、自定义球体、倒扣灯罩与偏离目标拦截", () => {
  const placeLevel = modeling.get("composition-00-place");
  const [cubeTarget, sphereTarget] = placeLevel.sceneGuide.objects;
  const makeBounds = (center, dims) => ({
    min: center.map((c, i) => c - dims[i] / 2),
    max: center.map((c, i) => c + dims[i] / 2),
  });

  // 正向 1：学生在编辑模式移动顶点或 Ctrl+A 应用位置，原点停在 [0,0,0]，但 tableBounds 准确落在目标范围
  const editedSnap = snapshot([
    {
      ...placed("subject-cube", "subject-cube", "cube", [0, 0, 0], cubeTarget.dimensions),
      tableLocation: [0, 0, 0],
      tableBounds: makeBounds(cubeTarget.location, cubeTarget.dimensions),
    },
    {
      ...placed("subject-sphere", "subject-sphere", "uv_sphere", [0, 0, 0], sphereTarget.dimensions),
      tableLocation: [0, 0, 0],
      tableBounds: makeBounds(sphereTarget.location, sphereTarget.dimensions),
    },
  ]);
  const editedResult = scoreLevel(placeLevel, editedSnap);
  assert.equal(editedResult.passed, true);
  assert.equal(editedResult.gradeStatus, "graded");
  assert.ok(editedResult.score100 >= 90);

  // 反向 1：编辑模式/改名回退绑定的物体尺寸严重偏离或悬空，绝不能被错误认可
  const badSizeSnap = structuredClone(editedSnap);
  badSizeSnap.added[0].tableBounds = makeBounds([-.18, .02, .24], [.36, .12, .10]);
  const badSizeResult = scoreLevel(placeLevel, badSizeSnap);
  assert.equal(badSizeResult.passed, false);
  assert.ok((badSizeResult.score100 ?? 0) < 60);

  // 反向 2：物体在台面外或被隐藏时，绝不能借回退机制得分
  const hiddenSnap = structuredClone(editedSnap);
  hiddenSnap.added[1].renderVisible = false;
  const hiddenResult = scoreLevel(placeLevel, hiddenSnap);
  assert.equal(hiddenResult.passed, false);

  // 正向 2 + 反向 3：台灯对称底座绕 Z 旋转 90° 外形吻合应通过，但圆锥灯罩倒扣必须不通过
  const lampLevel = modeling.get("structure-01-lamp-frame");
  const makeLamp = (shadeRot, baseRot = [0, 0, 0]) => snapshot(
    lampLevel.lampGuide.objects.map(({ role, primitive, location, dimensions }, i) => {
      const rot = role === "lamp-shade" ? shadeRot : role === "lamp-base" ? baseRot : [0, 0, 0];
      return {
        ...placed(role, role, primitive, location, dimensions, i ? { parent: "lamp-base" } : {}),
        rotationDeg: rot,
        tableBounds: makeBounds(location, dimensions),
      };
    }),
  );
  assert.equal(scoreLevel(lampLevel, makeLamp([0, 0, 0], [0, 0, 90])).passed, true);
  assert.equal(scoreLevel(lampLevel, makeLamp([180, 0, 0])).passed, false);

  // 暂无法评价：学生建了完全自定义物体导致所有项缺对象映射，不给学生记 0 分低分
  const customOnlySnap = snapshot([
    placed("custom-art", null, "unknown", [0, 0, .1], [.2, .2, .2]),
  ]);
  const ungraded = scoreLevel(placeLevel, customOnlySnap);
  assert.equal(ungraded.gradeStatus, "ungraded");
  assert.equal(ungraded.score100, null);
  assert.equal(ungraded.band, "ungraded");
});

test("专项反向防误判：错几何体+正确名称/包围盒/位置必拦截；正几何体任意命名与多候选/复杂替代行为受控", () => {
  const placeLevel = modeling.get("composition-00-place");
  const [cubeTarget, sphereTarget] = placeLevel.sceneGuide.objects;
  const lampLevel = modeling.get("structure-01-lamp-frame");
  const makeBounds = (center, dims) => ({
    min: center.map((c, i) => c - dims[i] / 2),
    max: center.map((c, i) => c + dims[i] / 2),
  });

  // 1. 错误几何体（cube）冒用正确名称（经纬球）、正确角色、正确包围盒、正确空间位置 → 绝不能获高分
  const spoofSphereSnap = snapshot([
    {
      ...placed("Cube", "subject-cube", "cube", cubeTarget.location, cubeTarget.dimensions),
      tableBounds: makeBounds(cubeTarget.location, cubeTarget.dimensions),
    },
    {
      ...placed("经纬球", "subject-sphere", "cube", sphereTarget.location, sphereTarget.dimensions),
      tableBounds: makeBounds(sphereTarget.location, sphereTarget.dimensions),
    },
  ]);
  const spoofSphereRes = scoreLevel(placeLevel, spoofSphereSnap);
  assert.equal(spoofSphereRes.passed, false);
  assert.ok((spoofSphereRes.score100 ?? 0) < 60, `错几何体冒充球体不得获高分，实得 ${spoofSphereRes.score100}`);

  // 2. 台灯圆锥灯罩用 cube 冒充（即使名称、角色、包围盒、位置、直立朝向全对）→ 绝不能获高分
  const spoofLampSnap = snapshot(
    lampLevel.lampGuide.objects.map(({ role, primitive, location, dimensions }, i) => ({
      ...placed(role === "lamp-shade" ? "圆锥灯罩" : role, role, role === "lamp-shade" ? "cube" : primitive, location, dimensions, i ? { parent: "lamp-base" } : {}),
      rotationDeg: [0, 0, 0],
      tableBounds: makeBounds(location, dimensions),
    })),
  );
  const spoofLampRes = scoreLevel(lampLevel, spoofLampSnap);
  assert.equal(spoofLampRes.passed, false);
  assert.ok((spoofLampRes.score100 ?? 0) < 60, `方体冒充圆锥灯罩不得获高分，实得 ${spoofLampRes.score100}`);

  // 3. 正确几何体任意命名（未预绑 role，完全自定义名称）→ 应按真实几何与位置正常获高分
  const arbitraryNameSnap = snapshot([
    {
      ...placed("我的方盒_X", null, "cube", cubeTarget.location, cubeTarget.dimensions),
      tableBounds: makeBounds(cubeTarget.location, cubeTarget.dimensions),
    },
    {
      ...placed("随便起个名_99", null, "uv_sphere", sphereTarget.location, sphereTarget.dimensions),
      tableBounds: makeBounds(sphereTarget.location, sphereTarget.dimensions),
    },
  ]);
  const arbitraryNameRes = scoreLevel(placeLevel, arbitraryNameSnap);
  assert.equal(arbitraryNameRes.passed, true);
  assert.ok(arbitraryNameRes.score100 >= 90);

  // 4. 多候选对象：台面上出现两个可见立方体时拒绝模糊匹配；若多出的是隐藏参考件则不阻断
  const multiVisibleSnap = structuredClone(arbitraryNameSnap);
  multiVisibleSnap.added.push({
    ...placed("多余方盒", null, "cube", [0.1, 0.1, 0.1], cubeTarget.dimensions),
    tableBounds: makeBounds([0.1, 0.1, 0.1], cubeTarget.dimensions),
  });
  assert.equal(scoreLevel(placeLevel, multiVisibleSnap).passed, false);

  const hiddenExtraSnap = structuredClone(multiVisibleSnap);
  hiddenExtraSnap.added[2].renderVisible = false;
  assert.equal(scoreLevel(placeLevel, hiddenExtraSnap).passed, true);

  // 5. 复杂替代建模（单网格挤出台灯，primitive="unknown"）→ 不误判高分，且进入暂无法评价（不记低分）供教师复核
  const mergedLampSnap = snapshot([
    {
      ...placed("台灯整体挤出", null, "unknown", [0, 0, 0.22], [0.22, 0.22, 0.44]),
      tableBounds: makeBounds([0, 0, 0.22], [0.22, 0.22, 0.44]),
    },
  ]);
  const mergedLampRes = scoreLevel(lampLevel, mergedLampSnap);
  assert.equal(mergedLampRes.passed, false);
  assert.equal(mergedLampRes.gradeStatus, "ungraded");
  assert.equal(mergedLampRes.score100, null);
});
