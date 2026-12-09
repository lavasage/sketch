import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyPatch, checkAdjust, checkSetup, quantity, resolveLevel, scoreLevel } from "./score.mjs";
import { fromEulerDeg } from "./score-placement.mjs";

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const levelsById = file => new Map(load(`../${file}.levels.json`).levels.map(level => [level.id, level]));
const [batch3, batch4, modeling, frame] = ["batch3", "batch4", "modeling", "studio-frame"].map(levelsById);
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

test("公牛图只数没有角色的基本体，外框贴着素材", () => {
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

test("无 scene 配置的第三批关卡判分不抛 groundPlaneZ，公牛图优先使用真实 bounds", () => {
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

test("04-2 平滑直圆柱被拒，收口或真实内压口沿可以通过", () => {
  const level = modeling.get("structure-02-jar");
  const profile = termOf(level.scoring, "profile").profile;
  const jar = added("jar", "cylinder", [0.24, -0.04, 0.10], [0.16, 0.16, 0.20]);
  jar.mesh = { smooth: true, profile: profile.slice() };
  const current = snapshot([jar]);
  pass(scoreLevel(level, current), true);
  jar.mesh.profile.fill(0.075);
  const cylinder = scoreLevel(level, current);
  assert.equal(cylinder.passed, false);
  assert.match(termOf(cylinder, "jar-shape").advice, /中间一圈/);
  pass(scoreLevel(level, current, { stepId: "smooth" }), false);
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

test("07-2 近切开场两种意图均拒，留缝与轻挡各有可通过动作及建议", () => {
  const level = batch4.get("space-02-overlap");
  const current = snapshot();
  cameraConfig(current).projection = { type: "ORTHO", min: [-4, -4], max: [4, 4] };
  const book = added("front", "cube", [-1.48, -2, 1.65], [1, 1, 0.8]);
  current.added = [book, added("middle", "cylinder", [0, 0, 2], [2, 2, 2])];
  const check = (intentId) => scoreLevel(level, current, { intentId });
  for (const [x, apart, overlap] of [[-1.48, false, false], [-1.7, true, false], [-0.8, false, true]]) {
    book.location[0] = x;
    for (const [intent, passed] of Object.entries({ apart, overlap })) {
      const result = check(intent);
      pass(result, passed, `${intent} X=${x}`);
      if (x === -1.48) assert.match(result.terms[0].advice, intent === "apart" ? /空隙/ : /向右挪/);
    }
  }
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

  const expectedAdvice = /X=0\.45、Y=-0\.45、Z=0\.55/;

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

test("P4: structure-01-lamp-frame 底座只改尺寸但 Z=0.4 悬空必判不通过并报位置偏差", () => {
  const level = modeling.get("structure-01-lamp-frame");
  assert.ok(level);

  const base = location => placed("立方体", "lamp-base", "cube", location, [0.14, 0.14, 0.03]);
  const rod = location => placed("圆柱", "lamp-rod", "cylinder", location, [0.03, 0.03, 0.2], { parent: "lamp-base" });
  const floatingSnap = snapshot([base([0, 0, 0.4]), rod([0, 0, 0.515])]);
  const floating = scoreLevel(level, floatingSnap);
  expectFields(floating, { passed: false, hardOk: false });
  const locTerm = termOf(floating, "base-location");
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
      assert.match(cropped.terms.find((term) => term.id === `${item.role}-margin`).advice, /画框/);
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
    added: size.setup.objects,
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
  added: structuredClone(card.setup.objects),
});

test("同一组陈列物切换构图风格，示例满分，其他风格不会继承成绩", () => {
  const [size, position] = [...frame.values()].filter(level => level.id.startsWith("composition-"));
  for (const [card, settings] of [
    [size, [["balanced", 75], ["open", 42], ["full", 94]]],
    [position, [[["center", "even"], 2.4], [["left", "even"], -6], [["right", "even"], 11]]],
  ]) {
    const initial = compositionSnapshot(card);
    initial.added = card.setup.objects;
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
  assert.match(grade("desk-lamp").terms.find(term => term.id === "warmth").advice, /0.65/);
});
