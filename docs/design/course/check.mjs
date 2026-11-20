/**
 * 课程清单一致性检查（零依赖）。
 *
 *   node docs/design/course/check.mjs [课件图片目录]
 *
 * 检查：单元 id 与序号；A 期单元五步齐全；实练引用的关卡存在；
 * gain 与关卡 skills 里的能力 ID 都在 skills.json；看图题答案在选项范围内；
 * 给出图片目录时，read／look／compare 引用的课件原图必须存在。
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const manifest = read(join(HERE, "course.manifest.json"));
const skills = new Set(read(join(HERE, "skills.json")).skills.map((s) => s.id));
const imageDir = process.argv[2] ? resolve(process.argv[2]) : null;

const problems = [];
const levelCache = new Map();
const levelsOf = (rel) => {
  const path = resolve(HERE, rel);
  if (!levelCache.has(path)) levelCache.set(path, existsSync(path) ? read(path) : null);
  return levelCache.get(path);
};
const needSkill = (id, at) => skills.has(id) || problems.push(`${at}：能力 ${id} 不在 skills.json`);
const needImage = (name, at) => {
  if (!imageDir || !name || !/^image\d+\./.test(name)) return;
  if (!existsSync(join(imageDir, name))) problems.push(`${at}：课件图 ${name} 不存在`);
};

const stages = new Set(manifest.drawingStages.map((s) => s.id));
manifest.units.forEach((unit, i) => {
  const at = `单元 ${unit.id}`;
  if (unit.index !== i) problems.push(`${at}：index 应为 ${i}`);
  if (unit.advancesTo && !stages.has(unit.advancesTo))
    problems.push(`${at}：未知作画阶段 ${unit.advancesTo}`);
  for (const id of unit.plannedSkills ?? []) needSkill(id, at);
  if (unit.phase !== "A") return;
  const s = unit.steps;
  if (!s) return problems.push(`${at}：A 期单元缺少 steps`);
  for (const r of s.read) needImage(r.image, `${at}.read 第 ${r.slide} 页`);
  needImage(s.look.image, `${at}.look`);
  for (const img of s.look.images ?? []) needImage(img, `${at}.look`);
  if (s.look.answer >= s.look.options.length) problems.push(`${at}.look：答案越界`);
  for (const ref of s.compare.references) needImage(ref.image, `${at}.compare`);
  for (const id of [...s.gain.skills, ...(s.gain.optionalSkills ?? [])])
    needSkill(id, `${at}.gain`);
  for (const ex of s.do) {
    const doc = levelsOf(ex.levels);
    const level = doc?.levels.find((l) => l.id === ex.level);
    if (!level) {
      problems.push(`${at}.do：找不到关卡 ${ex.level}（${ex.levels}）`);
      continue;
    }
    for (const id of level.skills ?? []) needSkill(id, `${at}.do ${ex.level}`);
  }
});

const aUnits = manifest.units.filter((u) => u.phase === "A");
const exercises = aUnits.reduce((n, u) => n + u.steps.do.length, 0);
console.log(
  `课程清单：${manifest.units.length} 个单元，A 期 ${aUnits.length} 个、实练 ${exercises} 个；能力 ${skills.size} 项`,
);
if (problems.length) {
  console.error("不通过：\n- " + problems.join("\n- "));
  process.exit(1);
}
console.log("全部通过");
