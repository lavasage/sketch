/**
 * 关卡配置自检：结构、一致性、判分。
 *
 *   node tools/verify.mjs                              用固件模板快照自查
 *   node tools/verify.mjs <blender-report.json>        额外与 Blender 实际状态对账
 *
 * 检查项：
 *   1. 结构：必填字段、id 唯一、风格统一
 *   2. 一致性：判分用的矩形必须同时出现在 overlays 里（学生看得见才算数）；
 *      可操作对象之间不重叠；白名单里没有越权命令
 *   3. 判分：起点必须不通关，参考解必须满星；再把参考解挪开一点必须掉星（阈值不是摆设）
 *   4. 对账（可选）：Blender 按同一份配置还原出的起始／解出状态与补丁推算一致
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPatch, resolveLevel, scoreLevel } from "./score.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const LEVELS = join(HERE, "..", "light-unit.levels.json");
const TEMPLATE = join(HERE, "fixtures", "light-template.json");

const doc = JSON.parse(readFileSync(LEVELS, "utf8"));
const template = JSON.parse(readFileSync(TEMPLATE, "utf8"));
const reportPath = process.argv[2];

const problems = [];
const fail = (msg) => problems.push(msg);
const ok = (msg) => console.log("  ✓ " + msg);

console.log(`关卡：${doc.unit.title}（${doc.levels.length} 关）\n`);

// ---------- 1. 结构 ----------
console.log("结构");
const ids = new Set();
for (const [i, level] of doc.levels.entries()) {
  const at = `levels[${i}]`;
  if (!level.id || ids.has(level.id)) fail(`${at}.id 缺失或重复`);
  ids.add(level.id);
  if (level.index !== i + 1) fail(`${at}.index 应为 ${i + 1}`);
  for (const key of [
    "title",
    "goal",
    "mode",
    "scoring",
    "interaction",
    "commands",
    "hints",
    "reveal",
  ]) {
    if (level[key] === undefined) fail(`${at}.${key} 缺失`);
  }
  if (!["hands-on", "agent"].includes(level.mode)) fail(`${at}.mode 非法`);
  if (level.mode === "agent" && !level.promptCard) fail(`${at} 是指挥关但没有 promptCard`);
  if (level.mode === "agent" && !level.limits.maxAgentTurns)
    fail(`${at} 是指挥关但没有 maxAgentTurns`);
  const weights = level.scoring.terms.reduce((s, t) => s + t.weight, 0);
  if (Math.abs(weights - 1) > 1e-9) fail(`${at} 判分权重和为 ${weights}，应为 1`);
  const stars = level.scoring.stars.map((s) => s.minScore);
  if (stars.some((v, k) => k > 0 && v <= stars[k - 1])) fail(`${at} 星级阈值不是递增`);
  if (stars.length !== 3) fail(`${at} 应有 3 档星级`);
  if (stars[0] !== level.scoring.passScore) fail(`${at} 一星阈值应等于 passScore`);
}
if (problems.length === 0) ok(`${ids.size} 关字段齐全，权重和为 1，星级递增`);

// ---------- 2. 一致性 ----------
console.log("\n一致性");
const before = problems.length;
for (const level of doc.levels) {
  const rects = (level.scene.overlays ?? []).filter((o) => o.kind === "rect");
  for (const term of level.scoring.terms.filter((t) => t.rect)) {
    const match = rects.find(
      (o) =>
        Math.abs(o.center[0] - term.rect.center[0]) < 1e-9 &&
        Math.abs(o.center[1] - term.rect.center[1]) < 1e-9 &&
        Math.abs(o.size[0] - term.rect.size[0]) < 1e-9 &&
        Math.abs(o.size[1] - term.rect.size[1]) < 1e-9,
    );
    if (!match) fail(`${level.id}/${term.id} 的判分矩形没有对应的 overlay，学生看不见`);
  }
  for (const objectId of level.interaction.operable) {
    if (level.interaction.locked.includes(objectId))
      fail(`${level.id} 的 ${objectId} 既可操作又被锁定`);
  }
  for (const objectId of [...level.interaction.operable, ...level.interaction.locked]) {
    if (!doc.template.objects[objectId]) fail(`${level.id} 引用了模板里没有的 ${objectId}`);
  }
  for (const command of level.commands.allow) {
    if (["run_script", "open_file", "save_file", "delete_object"].includes(command))
      fail(`${level.id} 白名单里出现越权命令 ${command}`);
  }
  for (const command of level.commands.deny) {
    if (level.commands.allow.includes(command))
      fail(`${level.id} 的 ${command} 同时在白名单和黑名单`);
  }
  if (!level.commands.allow.includes("read_scene"))
    fail(`${level.id} 必须允许 read_scene，否则无法判分`);

  // 参考解碰过的对象必须可操作，否则插件会拦下这条指令
  for (const objectId of Object.keys(level.solution ?? {})) {
    if (!level.interaction.operable.includes(objectId))
      fail(`${level.id} 的参考解改了 ${objectId}，但它不在 operable 里`);
  }
  const touchLight = Object.values(level.solution ?? {}).some((v) => v.light);
  if (touchLight && !level.commands.allow.includes("set_light_energy"))
    fail(`${level.id} 的参考解改了灯参数，但白名单没有 set_light_energy`);
  if (
    level.commands.allow.includes("set_light_energy") &&
    !level.interaction.operable.some((id) => id.includes("light"))
  )
    fail(`${level.id} 允许 set_light_energy，但没有可操作的光`);
}
if (problems.length === before) ok("判分矩形都有 overlay；可操作与锁定不冲突；白名单无越权命令");

// ---------- 3. 判分 ----------
console.log("\n判分");
for (const level of doc.levels) {
  const resolved = resolveLevel(doc, level);
  const start = applyPatch(template, level.scene.overrides);
  const solved = applyPatch(start, level.solution);

  const s0 = scoreLevel(resolved, start);
  const s1 = scoreLevel(resolved, solved);

  if (s0.passed) fail(`${level.id} 起点就通关了（score=${s0.score}）`);
  if (!s1.passed) fail(`${level.id} 参考解没通关（score=${s1.score}）`);
  if (s1.score < 0.97) fail(`${level.id} 参考解只有 ${s1.score} 分，够不到三星`);

  // 扰动：把参考解的关键量挪开一点，必须掉星，否则阈值是摆设
  const probe = structuredClone(level.solution);
  const firstKey = Object.keys(probe)[0];
  if (probe[firstKey].location)
    probe[firstKey].location = probe[firstKey].location.map((v, k) => (k === 1 ? v + 1.2 : v));
  else if (probe[firstKey].light) probe[firstKey].light.energy = probe[firstKey].light.energy * 2.2;
  const s2 = scoreLevel(resolved, applyPatch(start, probe));
  if (s2.stars >= 3) fail(`${level.id} 参考解挪开一点仍拿三星（score=${s2.score}），阈值太松`);

  console.log(
    `  ${level.id.padEnd(24)} 起点 ${s0.score.toFixed(2)}（不通关） → 参考解 ${s1.score.toFixed(2)}（${s1.stars}★） → 挪开一点 ${s2.score.toFixed(2)}（${s2.stars}★）`,
  );
}

// ---------- 4. 与 Blender 对账 ----------
if (reportPath) {
  console.log("\nBlender 对账");
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const near = (a, b) => Math.abs(a - b) < 1e-4;
  let mismatches = 0;
  for (const entry of report.levels) {
    const level = doc.levels.find((l) => l.id === entry.id);
    if (!level) {
      fail(`Blender 报告里有未知关卡 ${entry.id}`);
      continue;
    }
    const expectStart = applyPatch(template, level.scene.overrides);
    const expectSolved = applyPatch(expectStart, level.solution);
    for (const [label, actual, expect] of [
      ["起始", entry.start, expectStart],
      ["解出", entry.solved, expectSolved],
    ]) {
      for (const objectId of Object.keys(expect.objects)) {
        const a = actual.objects[objectId].location;
        const b = expect.objects[objectId].location;
        if (!a.every((v, k) => near(v, b[k]))) {
          fail(`${entry.id} ${label} ${objectId}.location 与配置不一致：${a} ≠ ${b}`);
          mismatches += 1;
        }
      }
      for (const lightId of Object.keys(expect.lights ?? {})) {
        if (!near(actual.lights[lightId].energy, expect.lights[lightId].energy)) {
          fail(`${entry.id} ${label} ${lightId}.energy 不一致`);
          mismatches += 1;
        }
      }
    }
  }
  if (mismatches === 0) ok(`${report.levels.length} 关的起始／解出状态与 Blender 实际一致`);
}

// ---------- 结果 ----------
console.log("");
if (problems.length > 0) {
  console.error(`失败 ${problems.length} 项：`);
  for (const p of problems) console.error("  ✗ " + p);
  process.exitCode = 1;
} else {
  console.log("全部通过。");
}
