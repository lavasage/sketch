/**
 * 取景判分参考实现（P0-31 · 「走进画室」「构图」单元）——已并入 `score.mjs`。
 *
 * 这个文件保留给旧调用与自检：真正算分的是 `score.mjs` 里的 `quantity`
 * `frameQuantity`、`termDistance` 与 `scoreLevel`，这里只做转出与命令行。
 *
 * 用法：
 *   node score-frame.mjs <levels.json> <snapshot.json>
 *   node score-frame.mjs --self-test
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyPatch,
  checkAdjust,
  checkSetup,
  frameQuantity,
  projectToFrame,
  resolveLevel,
  scoreLevel,
  subjectCentroid,
  subjectFrameBox,
  viewEye,
  viewsFramed,
  viewsMinSeparation,
} from "./score.mjs";

export {
  applyPatch as applyFramePatch,
  checkAdjust,
  checkSetup,
  frameQuantity,
  projectToFrame,
  resolveLevel as resolveFrameLevel,
  subjectCentroid,
  subjectFrameBox,
  viewEye,
  viewsFramed,
  viewsMinSeparation,
};

/** 单关判分：与 `scoreLevel` 同一份实现。 */
export function scoreFrameLevel(level, snapshot, options) {
  return scoreLevel(level, snapshot, options);
}

/** 按配置跑全部关卡：起点必须不过关，参考解必须三星，参考解扰动后必须掉星。 */
export function checkUnit(doc, baseSnapshot) {
  const problems = [];
  const rows = [];
  for (const raw of doc.levels) {
    if (!raw.solution || !raw.nudged) continue;
    const level = resolveLevel(doc, raw);
    const base = raw.setup
      ? {
          ...baseSnapshot,
          added: raw.setup.objects.map((item) => ({
            ...item,
            rotationDeg: item.rotationDeg ?? [0, 0, 0],
          })),
        }
      : baseSnapshot;
    const initial = applyPatch(base, raw.start);
    const options = { initialSnapshot: initial };
    const start = scoreLevel(level, initial, options);
    const solved = scoreLevel(level, applyPatch(initial, raw.solution), options);
    const nudged = scoreLevel(level, applyPatch(initial, raw.nudged), options);
    rows.push({ id: raw.id, start, solved, nudged });
    if (start.passed) problems.push(`${raw.id} 起点就过关了`);
    if (solved.stars !== 3) problems.push(`${raw.id} 参考解只有 ${solved.stars} 星`);
    if (nudged.stars >= 3) problems.push(`${raw.id} 参考解扰动后仍三星，阈值过松`);
  }
  return { problems, rows };
}

/** ---------- 命令行 ---------- */

function report(rows) {
  for (const { id, start, solved, nudged } of rows) {
    console.log(
      `${id}  起点 ${start.score}（${start.stars}★）  参考解 ${solved.score}（${solved.stars}★）  扰动 ${nudged.score}（${nudged.stars}★）`,
    );
    for (const t of solved.terms) console.log(`    ${t.id}: ${JSON.stringify(t.value)}`);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const args = isMain ? process.argv.slice(2) : [];
if (args[0] === "--self-test") {
  const here = new URL("..", import.meta.url);
  const doc = JSON.parse(readFileSync(new URL("studio-frame.levels.json", here), "utf8"));
  const base = JSON.parse(
    readFileSync(new URL("tools/fixtures/light-template.json", here), "utf8"),
  );
  base.cameras = { "camera-main": { lens: 50, sensorWidth: 36, aspect: 4 / 3 } };
  const { problems, rows } = checkUnit(doc, base);
  report(rows);
  if (problems.length) {
    console.error("\n不通过：\n- " + problems.join("\n- "));
    process.exit(1);
  }
  console.log("\n全部通过");
} else if (args.length === 2) {
  const doc = JSON.parse(readFileSync(args[0], "utf8"));
  const snap = JSON.parse(readFileSync(args[1], "utf8"));
  for (const raw of doc.levels) {
    console.log(JSON.stringify(scoreLevel(resolveLevel(doc, raw), snap), null, 2));
  }
}
