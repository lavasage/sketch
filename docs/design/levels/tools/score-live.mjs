/**
 * 验收窗口的实时判分：把一次「检查」的读数按结构标定口径算一遍，并给出中文差在哪。
 *
 *   node docs/design/levels/tools/score-live.mjs --level structure-01-lamp-frame \
 *        --snapshot <last-snapshot.json>
 *
 * 快照文件是 classroom.py check 写出的 {cases:{<attemptId>:{added:[...]}}}，取第一条即可。
 */

import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const here = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const repo = resolve(here, "..", "..", "..", "..");
const { scoreLevel } = await import(pathToFileURL(join(here, "score.mjs")).href);

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

const levelId = argument("level") ?? "structure-01-lamp-frame";
const snapshotPath = argument("snapshot");
if (!snapshotPath) throw new Error("需要 --snapshot <last-snapshot.json>");

const terms = JSON.parse(
  await readFile(
    join(repo, "docs", "design", "levels", "structure-calibration-terms.json"),
    "utf8",
  ),
);
const level = terms.levels.find((item) => item.id === levelId);
if (!level) throw new Error(`没有这一关：${levelId}`);

const payload = JSON.parse(await readFile(snapshotPath, "utf8"));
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

/** 把「差多少」算成能照着做的一句话：厘米为单位，带方向。 */
function actionsFor(level, added, rows) {
  const byRole = new Map(added.map((item) => [item.role, item]));
  const cm = (value) => (Math.round(value * 1000) / 10).toFixed(1);
  const out = [];
  for (const row of rows) {
    if (row.hit >= 0.999) continue;
    const spec = level.terms.find((item) => item.id === row.id);
    if (!spec) continue;
    if (spec.quantity === "pair.contact" && spec.of?.length === 2) {
      const [upper, lower] = spec.of.map((role) => byRole.get(role));
      if (upper && lower) {
        const bottom = upper.location[2] - upper.dimensions[2] / 2;
        const top = lower.location[2] + lower.dimensions[2] / 2;
        const gap = bottom - top;
        out.push({
          term: row.id,
          text:
            gap > 0
              ? `${upper.role} 底部离 ${lower.role} 顶面 ${cm(gap)} 厘米：把它往下移 ${cm(gap)} 厘米（G Z -${cm(gap)}）。`
              : `${upper.role} 插进 ${lower.role} ${cm(-gap)} 厘米：往上抬 ${cm(-gap)} 厘米。`,
        });
        continue;
      }
    }
    if (spec.quantity === "pair.axisAligned" && spec.of?.length === 2) {
      const [a, b] = spec.of.map((role) => byRole.get(role));
      if (a && b) {
        const dx = a.location[0] - b.location[0];
        const dy = a.location[1] - b.location[1];
        out.push({
          term: row.id,
          text: `${a.role} 偏离 ${b.role} 中心 X ${cm(dx)}、Y ${cm(dy)} 厘米：把 ${a.role} 移到 X=${b.location[0].toFixed(3)}、Y=${b.location[1].toFixed(3)}。`,
        });
        continue;
      }
    }
    if (spec.quantity === "mesh.dimensions" && spec.dimensions) {
      const object = byRole.get(spec.object);
      if (object) {
        const parts = ["x", "y", "z"].map((axis, index) => {
          const delta = object.dimensions[index] - spec.dimensions[index];
          return `${axis.toUpperCase()} ${cm(object.dimensions[index])}（目标 ${cm(spec.dimensions[index])}，差 ${cm(delta)}）`;
        });
        out.push({ term: row.id, text: `${spec.object} 尺寸 ${parts.join("、")} 厘米。` });
        continue;
      }
    }
    if (spec.quantity === "mesh.profile" && Array.isArray(spec.profile)) {
      const object = byRole.get(spec.object);
      const profile = object?.mesh?.profile;
      if (Array.isArray(profile) && profile.length === spec.profile.length) {
        let worst = 0;
        for (let index = 0; index < profile.length; index += 1) {
          const delta = Math.abs(profile[index] - spec.profile[index]);
          if (delta > Math.abs(profile[worst] - spec.profile[worst])) worst = index;
        }
        const height = Math.round((worst / (spec.profile.length - 1)) * 100);
        out.push({
          term: row.id,
          text: `剖面最差在 ${height}% 高度：半径 ${cm(profile[worst])} 厘米，参考 ${cm(spec.profile[worst])} 厘米。`,
        });
        continue;
      }
    }
    if (spec.quantity === "object.proportion") {
      out.push({
        term: row.id,
        text: `高/直径比 ${Number(row.value).toFixed(2)}，目标是 ${spec.target}：按比例改高度或直径。`,
      });
      continue;
    }
    if (spec.quantity === "mesh.bevelled") {
      out.push({ term: row.id, text: "还没有倒角：选中书脊那条边，Ctrl+B 输入 0.004。" });
      continue;
    }
    if (row.hint) out.push({ term: row.id, text: row.hint });
  }
  return out;
}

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
  // 空台面或对象还没做出来：这不是崩溃，是「还不能判」。
  console.log(
    JSON.stringify(
      {
        level: levelId,
        added: added.map((i) => i.role),
        score: 0,
        passed: false,
        pending: error.message,
      },
      null,
      1,
    ),
  );
  process.exit(0);
}

const rows = score.terms.map((term) => {
  const spec = level.terms.find((item) => item.id === term.id);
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

console.log(
  JSON.stringify(
    {
      level: levelId,
      added: added.map((item) => ({ role: item.role, dimensions: item.dimensions })),
      score: score.score,
      passed: score.passed,
      hardOk: score.hardOk,
      terms: rows,
      actions: actionsFor(level, added, rows),
    },
    null,
    1,
  ),
);
