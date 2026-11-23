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
    },
    null,
    1,
  ),
);
