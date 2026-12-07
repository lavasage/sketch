/** QA：两关使用真实 Blender 回读，分别检查 0 分和参考解通过。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveLevel, scoreLevel } from "./score.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const evidence = read(process.argv[2]);
for (const [file, id] of [
  ["studio-frame", "studio-01-walk-around"],
  ["light-unit", "light-01-shadow-tile"],
]) {
  const doc = read(new URL(`../${file}.levels.json`, import.meta.url));
  const level = resolveLevel(
    doc,
    doc.levels.find((item) => item.id === id),
  );
  const { initial, solution } = evidence[id];
  const start = scoreLevel(level, initial);
  const end = scoreLevel(level, solution);
  console.log(JSON.stringify({ id, start, end }, null, 2));
  assert.equal(start.score, 0, `${id} 的起点应为 0 分`);
  assert.equal(end.passed, true, `${id} 的参考解应过关`);
}
