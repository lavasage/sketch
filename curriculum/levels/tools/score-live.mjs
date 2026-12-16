/**
 * 验收窗口的实时判分：把一次「检查」的读数按结构标定口径算一遍，并给出中文差在哪。
 *
 *   node curriculum/levels/tools/score-live.mjs --level structure-01-lamp-frame \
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

const catalog = await jsonFile(new URL("../modeling.levels.json", import.meta.url));
const level = catalog.levels.find(item => item.id === levelId);
if (!level) throw new Error("没有这一关：" + levelId);
const payload = await jsonFile(snapshotPath);
const snapshot = payload.cases ? Object.values(payload.cases)[0] : payload;
if (!snapshot?.added) throw new Error("缺少 Blender 场景快照");
const report = scoreLevel(level, snapshot);
console.log(JSON.stringify({
  level: levelId,
  added: snapshot.added.map(({ role, dimensions }) => ({ role, dimensions })),
  ...report,
  actions: report.terms.filter(term => term.hit < 1).map(term => term.advice ?? term.label),
}, null, 2));
