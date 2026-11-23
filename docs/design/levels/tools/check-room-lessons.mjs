/** QA：两关使用真实 Blender 回读，分别检查 0 分和参考解通过。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveLevel, scoreLevel } from "./score.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const evidence = read(process.argv[2]);
for (const [file, id, sample = id] of [
  ["studio-frame", "studio-01-walk-around"],
  ["light-unit", "light-01-shadow-tile"],
  ["light-unit", "light-01-shadow-tile", "carried-shadow"],
]) {
  const doc = read(new URL(`../${file}.levels.json`, import.meta.url));
  const level = resolveLevel(
    doc,
    doc.levels.find((item) => item.id === id),
  );
  const { initial, solution } = evidence[sample];
  const start = scoreLevel(level, initial);
  const end = scoreLevel(level, solution);
  console.log(JSON.stringify({ id, sample, start, end }, null, 2));
  assert.equal(start.score, 0, `${sample} 的起点应为 0 分`);
  assert.equal(end.passed, true, `${sample} 的参考解应过关`);
}
