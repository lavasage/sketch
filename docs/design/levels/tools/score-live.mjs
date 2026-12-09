/**
 * 验收窗口的实时判分：把一次「检查」的读数按结构标定口径算一遍，并给出中文差在哪。
 *
 *   node docs/design/levels/tools/score-live.mjs --level structure-01-lamp-frame \
 *        --snapshot <last-snapshot.json>
 *
 * 快照文件是 classroom.py check 写出的 {cases:{<attemptId>:{added:[...]}}}，取第一条即可。
 */

import { readFile } from "node:fs/promises";
import process from "node:process";
import { scoreLevel } from "./score.mjs";

const jsonFile = async path => JSON.parse(await readFile(path, "utf8"));

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

const levelId = argument("level") ?? "structure-01-lamp-frame";
const snapshotPath = argument("snapshot");
if (!snapshotPath) throw new Error("需要 --snapshot <last-snapshot.json>");

const terms = await jsonFile(new URL("../structure-calibration-terms.json", import.meta.url));
const level = terms.levels.find((item) => item.id === levelId);
if (!level) throw new Error(`没有这一关：${levelId}`);

const payload = await jsonFile(snapshotPath);
const added = Object.values(payload.cases)[0]?.added ?? [];

// 场景边界按标定尺寸给：判分要拿它算包围盒。
const bounds = {};
for (const term of level.terms) {
  for (const role of term.of ?? [term.object]) {
    if (!role || bounds[role]) continue;
    const size = level.start.sizes[role]?.dimensions ?? level.start.sizes[role]?.target;
    bounds[role] = { bounds: { halfExtents: (size ?? [0.1, 0.1, 0.1]).map((v) => v / 2) } };
  }
}

const cm = value => (Math.round(value * 1000) / 10).toFixed(1);
const advice = {
  "pair.contact": (_spec, _row, _object, [upper, lower]) => {
    const bottom = upper.location[2] - upper.dimensions[2] / 2;
    const top = lower.location[2] + lower.dimensions[2] / 2;
    const gap = bottom - top;
    return gap > 0
      ? `${upper.role} 底部离 ${lower.role} 顶面 ${cm(gap)} 厘米：把它往下移 ${cm(gap)} 厘米（G Z -${cm(gap)}）。`
      : `${upper.role} 插进 ${lower.role} ${cm(-gap)} 厘米：往上抬 ${cm(-gap)} 厘米。`;
  },
  "pair.axisAligned": (_spec, _row, _object, [a, b]) => {
    const dx = a.location[0] - b.location[0];
    const dy = a.location[1] - b.location[1];
    return `${a.role} 偏离 ${b.role} 中心 X ${cm(dx)}、Y ${cm(dy)} 厘米：把 ${a.role} 移到 X=${b.location[0].toFixed(3)}、Y=${b.location[1].toFixed(3)}。`;
  },
  "mesh.dimensions": (spec, _row, object) => {
    if (!object || !spec.dimensions) return;
    const parts = ["X", "Y", "Z"].map((axis, index) => {
      const actual = object.dimensions[index], target = spec.dimensions[index];
      return `${axis} ${cm(actual)}（目标 ${cm(target)}，差 ${cm(actual - target)}）`;
    });
    return `${spec.object} 尺寸 ${parts.join("、")} 厘米。`;
  },
  "mesh.profile": (spec, _row, object) => {
    const profile = object?.mesh?.profile;
    if (!Array.isArray(spec.profile) || !Array.isArray(profile) || profile.length !== spec.profile.length) return;
    const delta = index => Math.abs(profile[index] - spec.profile[index]);
    const worst = profile.reduce((worst, _radius, index) => delta(index) > delta(worst) ? index : worst, 0);
    const height = Math.round((worst / (spec.profile.length - 1)) * 100);
    return `剖面最差在 ${height}% 高度：半径 ${cm(profile[worst])} 厘米，参考 ${cm(spec.profile[worst])} 厘米。`;
  },
  "object.proportion": (spec, row) => `高/直径比 ${Number(row.value).toFixed(2)}，目标是 ${spec.target}：按比例改高度或直径。`,
  "mesh.bevelled": () => "还没有倒角：选中书脊那条边，Ctrl+B 输入 0.004。",
};

function actionsFor(added, rows, termsById) {
  const byRole = new Map(added.map(item => [item.role, item]));
  return rows.flatMap(row => {
    if (row.hit >= 0.999) return [];
    const spec = termsById.get(row.id);
    if (!spec) return [];
    const pair = spec.of?.length === 2 ? spec.of.map(role => byRole.get(role)) : [];
    const canMeasure = !spec.quantity?.startsWith("pair.") || (pair.length === 2 && pair.every(Boolean));
    const show = Object.hasOwn(advice, spec.quantity) && canMeasure ? advice[spec.quantity] : undefined;
    const text = show?.(spec, row, byRole.get(spec.object), pair) ?? row.hint;
    return text ? [{ term: row.id, text }] : [];
  });
}

const termsById = new Map();
for (const term of level.terms) if (!termsById.has(term.id)) termsById.set(term.id, term);
const print = data => console.log(JSON.stringify(data, null, 1));
let score;
try {
  score = scoreLevel(
    {
      id: levelId,
      scene: { groundPlaneZ: 0, objects: bounds, overrides: {}, overlays: [] },
      scoring: { terms: level.terms, passScore: 0.75, hardFloor: 0.6, stars: [] },
    },
    {
      templateId: "structure",
      templateVersion: 1,
      sessionId: "00000000-0000-4000-8000-000000000001",
      attemptId: "00000000-0000-4000-8000-000000000002",
      capturedAt: new Date().toISOString(),
      objects: {},
      added,
    },
  );
} catch (error) {
  print({ level: levelId, added: added.map(item => item.role), score: 0, passed: false, pending: error.message });
  process.exit(0);
}

const rows = score.terms.map((term) => {
  const spec = termsById.get(term.id);
  return {
    id: term.id,
    label: spec?.label ?? term.id,
    value: term.value,
    distance: term.distance,
    hit: term.hit,
    weight: term.weight,
    hint: term.hit < 0.999 ? (level.failures?.[term.id] ?? "") : "",
  };
});

print({
  level: levelId,
  added: added.map(({ role, dimensions }) => ({ role, dimensions })),
  score: score.score, passed: score.passed, hardOk: score.hardOk,
  terms: rows, actions: actionsFor(added, rows, termsById),
});
